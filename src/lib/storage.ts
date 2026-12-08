import crypto from "node:crypto";
import { constants as fsConstants } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import type { Redis as UpstashRedisType } from "@upstash/redis";
import type IORedisType from "ioredis";

export interface CreatePasteParams {
  content: string;
  ttlSeconds: number | null;
  maxViews: number | null;
  startTimerOnOpen: boolean;
  nowMs: number;
}

export interface CreatedPaste {
  id: string;
  expiresAtMs: number | null;
}

export interface ConsumedPaste {
  content: string;
  remainingViews: number | null;
  expiresAtMs: number | null;
  ttlSeconds: number | null;
}

export interface PasteStatus {
  available: boolean;
  remainingViews: number | null;
  expiresAtMs: number | null;
  timerStarted: boolean;
  ttlSeconds: number | null;
}

interface StoredPasteRecord {
  id: string;
  content: string;
  createdAtMs: number;
  ttlSeconds: number | null;
  startTimerOnOpen: boolean;
  expiresAtMs: number | null;
  maxViews: number | null;
  views: number;
}

interface PasteStore {
  ping(): Promise<void>;
  create(params: CreatePasteParams): Promise<CreatedPaste>;
  consumeView(id: string, nowMs: number): Promise<ConsumedPaste | null>;
  checkStatus(id: string, nowMs: number): Promise<PasteStatus>;
}

interface RedisDriver {
  ping(): Promise<string>;
  hset(key: string, fields: Record<string, string>): Promise<unknown>;
  pexpire(key: string, ttlMs: number): Promise<unknown>;
  evalScript(script: string, key: string, args: string[]): Promise<unknown>;
}

const VALID_ID_REGEX = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_TIMEOUT_MS = 2_147_483_647;

const UNAVAILABLE_STATUS: PasteStatus = {
  available: false,
  remainingViews: null,
  expiresAtMs: null,
  timerStarted: false,
  ttlSeconds: null,
};

const CONSUME_PASTE_LUA = `
local key = KEYS[1]
local now_ms = tonumber(ARGV[1])
local delete_on_expired = ARGV[2]

if redis.call('EXISTS', key) == 0 then
  return nil
end

local vals = redis.call('HMGET', key, 'content', 'expires_at_ms', 'ttl_seconds', 'start_timer_on_open', 'max_views', 'views')
local content = vals[1]
local expires_at_ms_str = vals[2]
local ttl_seconds_str = vals[3]
local start_on_open = vals[4]
local max_views_str = vals[5]
local views_str = vals[6]

if not content then
  return nil
end

if expires_at_ms_str and expires_at_ms_str ~= '' then
  local expires_at_ms = tonumber(expires_at_ms_str)
  if now_ms >= expires_at_ms then
    if delete_on_expired == '1' then
      redis.call('DEL', key)
    end
    return nil
  end
elseif start_on_open == '1' and ttl_seconds_str and ttl_seconds_str ~= '' then
  local ttl_sec = tonumber(ttl_seconds_str)
  local new_expires = now_ms + (ttl_sec * 1000)
  expires_at_ms_str = string.format('%.0f', new_expires)
  redis.call('HSET', key, 'expires_at_ms', expires_at_ms_str)
  if delete_on_expired == '1' then
    redis.call('PEXPIRE', key, math.max(1000, ttl_sec * 1000))
  end
end

local remaining_views_str = ''
if max_views_str and max_views_str ~= '' then
  local max_views = tonumber(max_views_str)
  local views = tonumber(views_str or '0')
  if views >= max_views then
    redis.call('DEL', key)
    return nil
  end
  local new_views = redis.call('HINCRBY', key, 'views', 1)
  if new_views > max_views then
    redis.call('DEL', key)
    return nil
  end
  local rem = max_views - new_views
  remaining_views_str = tostring(rem)
  if rem == 0 then
    redis.call('DEL', key)
  end
end

return { content, expires_at_ms_str or '', remaining_views_str, ttl_seconds_str or '' }
`;

const CHECK_STATUS_LUA = `
local key = KEYS[1]
local now_ms = tonumber(ARGV[1])
local delete_on_expired = ARGV[2]

if redis.call('EXISTS', key) == 0 then
  return nil
end

local vals = redis.call('HMGET', key, 'expires_at_ms', 'ttl_seconds', 'start_timer_on_open', 'max_views', 'views')
local expires_at_ms_str = vals[1]
local ttl_seconds_str = vals[2]
local start_on_open = vals[3]
local max_views_str = vals[4]
local views_str = vals[5]

if expires_at_ms_str and expires_at_ms_str ~= '' then
  local expires_at_ms = tonumber(expires_at_ms_str)
  if now_ms >= expires_at_ms then
    if delete_on_expired == '1' then
      redis.call('DEL', key)
    end
    return nil
  end
end

local remaining_views_str = ''
if max_views_str and max_views_str ~= '' then
  local max_views = tonumber(max_views_str)
  local views = tonumber(views_str or '0')
  if views >= max_views then
    redis.call('DEL', key)
    return nil
  end
  remaining_views_str = tostring(max_views - views)
end

local timer_started_str = (expires_at_ms_str and expires_at_ms_str ~= '') and '1' or '0'
local pending_ttl_str = (start_on_open == '1' and ttl_seconds_str) or ttl_seconds_str or ''
return { expires_at_ms_str or '', remaining_views_str, timer_started_str, pending_ttl_str }
`;

function generateId(): string {
  return crypto.randomBytes(8).toString("base64url");
}

function pasteKey(id: string): string {
  return `paste:${id}`;
}

function deleteOnExpiredFlag(): string {
  return process.env.TEST_MODE !== "1" ? "1" : "0";
}

function parseLuaResult(result: unknown): ConsumedPaste | null {
  if (!Array.isArray(result) || result.length < 3) {
    return null;
  }
  const expiresRaw = result[1] == null ? "" : String(result[1]);
  const remainingRaw = result[2] == null ? "" : String(result[2]);
  const ttlRaw = result[3] == null ? "" : String(result[3]);

  return {
    content: String(result[0]),
    expiresAtMs: expiresRaw !== "" ? Number(expiresRaw) : null,
    remainingViews: remainingRaw !== "" ? Number(remainingRaw) : null,
    ttlSeconds: ttlRaw !== "" ? Number(ttlRaw) : null,
  };
}

function parseStatusLuaResult(result: unknown): PasteStatus {
  if (!Array.isArray(result) || result.length < 4) {
    return UNAVAILABLE_STATUS;
  }
  const expiresRaw = result[0] == null ? "" : String(result[0]);
  const remainingRaw = result[1] == null ? "" : String(result[1]);
  const timerStartedRaw = result[2] == null ? "0" : String(result[2]);
  const ttlRaw = result[3] == null ? "" : String(result[3]);

  return {
    available: true,
    expiresAtMs: expiresRaw !== "" ? Number(expiresRaw) : null,
    remainingViews: remainingRaw !== "" ? Number(remainingRaw) : null,
    timerStarted: timerStartedRaw === "1",
    ttlSeconds: ttlRaw !== "" ? Number(ttlRaw) : null,
  };
}

function createRedisStore(driver: RedisDriver): PasteStore {
  return {
    async ping() {
      const pong = await driver.ping();
      if (pong !== "PONG") {
        throw new Error("Unexpected Redis ping response");
      }
    },

    async create({ content, ttlSeconds, maxViews, startTimerOnOpen, nowMs }) {
      const id = generateId();
      const expiresAtMs =
        ttlSeconds !== null && !startTimerOnOpen
          ? nowMs + ttlSeconds * 1000
          : null;
      const key = pasteKey(id);

      await driver.hset(key, {
        content,
        created_at_ms: String(nowMs),
        ttl_seconds: ttlSeconds !== null ? String(ttlSeconds) : "",
        start_timer_on_open: startTimerOnOpen ? "1" : "0",
        expires_at_ms: expiresAtMs !== null ? String(expiresAtMs) : "",
        max_views: maxViews !== null ? String(maxViews) : "",
        views: "0",
      });

      if (process.env.TEST_MODE !== "1" && expiresAtMs !== null) {
        await driver.pexpire(key, Math.max(1000, expiresAtMs - Date.now()));
      }

      return { id, expiresAtMs };
    },

    async consumeView(id, nowMs) {
      if (!VALID_ID_REGEX.test(id)) return null;
      const result = await driver.evalScript(
        CONSUME_PASTE_LUA,
        pasteKey(id),
        [String(nowMs), deleteOnExpiredFlag()]
      );
      return parseLuaResult(result);
    },

    async checkStatus(id, nowMs) {
      if (!VALID_ID_REGEX.test(id)) return UNAVAILABLE_STATUS;
      const result = await driver.evalScript(
        CHECK_STATUS_LUA,
        pasteKey(id),
        [String(nowMs), deleteOnExpiredFlag()]
      );
      return parseStatusLuaResult(result);
    },
  };
}

let cachedUpstash: { url: string; token: string; client: UpstashRedisType } | null =
  null;

async function getUpstashClient(
  url: string,
  token: string
): Promise<UpstashRedisType> {
  if (!cachedUpstash || cachedUpstash.url !== url || cachedUpstash.token !== token) {
    const { Redis } = await import("@upstash/redis");
    cachedUpstash = {
      url,
      token,
      client: new Redis({ url, token, automaticDeserialization: false }),
    };
  }
  return cachedUpstash.client;
}

function createUpstashStore(url: string, token: string): PasteStore {
  return createRedisStore({
    async ping() {
      return (await getUpstashClient(url, token)).ping();
    },
    async hset(key, fields) {
      return (await getUpstashClient(url, token)).hset(key, fields);
    },
    async pexpire(key, ttlMs) {
      return (await getUpstashClient(url, token)).pexpire(key, ttlMs);
    },
    async evalScript(script, key, args) {
      return (await getUpstashClient(url, token)).eval(script, [key], args);
    },
  });
}

let cachedIoRedis: { url: string; client: IORedisType } | null = null;

async function getIoRedisClient(redisUrl: string): Promise<IORedisType> {
  if (!cachedIoRedis || cachedIoRedis.url !== redisUrl) {
    const { default: IORedis } = await import("ioredis");
    cachedIoRedis = {
      url: redisUrl,
      client: new IORedis(redisUrl, {
        maxRetriesPerRequest: 2,
        connectTimeout: 5000,
      }),
    };
  }
  return cachedIoRedis.client;
}

function createIoRedisStore(redisUrl: string): PasteStore {
  return createRedisStore({
    async ping() {
      return (await getIoRedisClient(redisUrl)).ping();
    },
    async hset(key, fields) {
      return (await getIoRedisClient(redisUrl)).hset(key, fields);
    },
    async pexpire(key, ttlMs) {
      return (await getIoRedisClient(redisUrl)).pexpire(key, ttlMs);
    },
    async evalScript(script, key, args) {
      return (await getIoRedisClient(redisUrl)).eval(script, 1, key, ...args);
    },
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function scheduleLocalUnlink(filePath: string, expiresAtMs: number | null) {
  if (process.env.TEST_MODE === "1" || expiresAtMs === null) return;
  const delayMs = expiresAtMs - Date.now();
  if (delayMs > 0 && delayMs <= MAX_TIMEOUT_MS) {
    const timer = setTimeout(() => {
      fs.unlink(filePath).catch(() => undefined);
    }, delayMs);
    timer.unref();
  }
}

async function withFileLock<T>(
  lockPath: string,
  fn: () => Promise<T>
): Promise<T> {
  const deadline = Date.now() + 5000;

  while (true) {
    try {
      await fs.mkdir(lockPath);
      break;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== "EEXIST" && code !== "EPERM" && code !== "EBUSY") {
        throw err;
      }
      try {
        const stats = await fs.stat(lockPath);
        if (Date.now() - stats.mtimeMs > 10000) {
          await fs.rmdir(lockPath).catch(() => undefined);
        }
      } catch {
        // Lock was released concurrently; retry acquisition.
      }
      if (Date.now() >= deadline) {
        throw new Error("Timed out acquiring paste lock");
      }
      await sleep(5 + Math.floor(Math.random() * 15));
    }
  }

  try {
    return await fn();
  } finally {
    await fs.rmdir(lockPath).catch(() => undefined);
  }
}

function createLocalFileStore(baseDir: string): PasteStore {
  const pastesDir = path.join(baseDir, "pastes");
  const locksDir = path.join(baseDir, "locks");

  async function ensureDirs() {
    await fs.mkdir(pastesDir, { recursive: true });
    await fs.mkdir(locksDir, { recursive: true });
  }

  async function readPasteFile(
    filePath: string
  ): Promise<StoredPasteRecord | null> {
    try {
      const raw = await fs.readFile(filePath, "utf8");
      return JSON.parse(raw) as StoredPasteRecord;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") {
        return null;
      }
      throw err;
    }
  }

  return {
    async ping() {
      await ensureDirs();
      await fs.access(pastesDir, fsConstants.R_OK | fsConstants.W_OK);
    },

    async create({ content, ttlSeconds, maxViews, startTimerOnOpen, nowMs }) {
      await ensureDirs();
      const id = generateId();
      const expiresAtMs =
        ttlSeconds !== null && !startTimerOnOpen
          ? nowMs + ttlSeconds * 1000
          : null;

      const record: StoredPasteRecord = {
        id,
        content,
        createdAtMs: nowMs,
        ttlSeconds,
        startTimerOnOpen,
        expiresAtMs,
        maxViews,
        views: 0,
      };

      const filePath = path.join(pastesDir, `${id}.json`);
      await fs.writeFile(filePath, JSON.stringify(record), {
        encoding: "utf8",
        flag: "wx",
      });
      scheduleLocalUnlink(filePath, expiresAtMs);

      return { id, expiresAtMs };
    },

    async consumeView(id, nowMs) {
      if (!VALID_ID_REGEX.test(id)) return null;
      await ensureDirs();
      const filePath = path.join(pastesDir, `${id}.json`);
      const lockPath = path.join(locksDir, `${id}.lock`);

      return withFileLock(lockPath, async () => {
        const record = await readPasteFile(filePath);
        if (!record) return null;

        if (record.expiresAtMs !== null && nowMs >= record.expiresAtMs) {
          if (process.env.TEST_MODE !== "1") {
            await fs.unlink(filePath).catch(() => undefined);
          }
          return null;
        }

        let needsWrite = false;
        let latchedNewExpiry = false;

        if (
          record.expiresAtMs === null &&
          record.startTimerOnOpen &&
          record.ttlSeconds !== null
        ) {
          record.expiresAtMs = nowMs + record.ttlSeconds * 1000;
          needsWrite = true;
          latchedNewExpiry = true;
        }

        let remainingViews: number | null = null;
        let exhaustedNow = false;
        if (record.maxViews !== null) {
          if (record.views >= record.maxViews) {
            await fs.unlink(filePath).catch(() => undefined);
            return null;
          }
          record.views += 1;
          remainingViews = record.maxViews - record.views;
          if (remainingViews <= 0) {
            exhaustedNow = true;
          } else {
            needsWrite = true;
          }
        }

        if (exhaustedNow) {
          await fs.unlink(filePath).catch(() => undefined);
        } else {
          if (needsWrite) {
            await fs.writeFile(filePath, JSON.stringify(record), "utf8");
          }
          if (latchedNewExpiry) {
            scheduleLocalUnlink(filePath, record.expiresAtMs);
          }
        }

        return {
          content: record.content,
          remainingViews,
          expiresAtMs: record.expiresAtMs,
          ttlSeconds: record.ttlSeconds ?? null,
        };
      });
    },

    async checkStatus(id, nowMs) {
      if (!VALID_ID_REGEX.test(id)) return UNAVAILABLE_STATUS;
      await ensureDirs();
      const filePath = path.join(pastesDir, `${id}.json`);
      const lockPath = path.join(locksDir, `${id}.lock`);

      return withFileLock(lockPath, async () => {
        const record = await readPasteFile(filePath);
        if (!record) return UNAVAILABLE_STATUS;

        if (record.expiresAtMs !== null && nowMs >= record.expiresAtMs) {
          if (process.env.TEST_MODE !== "1") {
            await fs.unlink(filePath).catch(() => undefined);
          }
          return UNAVAILABLE_STATUS;
        }

        if (record.maxViews !== null && record.views >= record.maxViews) {
          await fs.unlink(filePath).catch(() => undefined);
          return UNAVAILABLE_STATUS;
        }

        return {
          available: true,
          remainingViews:
            record.maxViews !== null ? record.maxViews - record.views : null,
          expiresAtMs: record.expiresAtMs,
          timerStarted: record.expiresAtMs !== null,
          ttlSeconds: record.ttlSeconds ?? null,
        };
      });
    },
  };
}

function resolveStore(): PasteStore {
  const upstashUrl =
    process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const upstashToken =
    process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;

  if (upstashUrl && upstashToken) {
    return createUpstashStore(upstashUrl, upstashToken);
  }

  if (process.env.REDIS_URL) {
    return createIoRedisStore(process.env.REDIS_URL);
  }

  if (process.env.VERCEL === "1") {
    return {
      async ping() {
        throw new Error(
          "Persistence layer not configured: set UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN (or KV_REST_API_URL and KV_REST_API_TOKEN)."
        );
      },
      async create() {
        throw new Error("Persistence layer not configured.");
      },
      async consumeView() {
        throw new Error("Persistence layer not configured.");
      },
      async checkStatus() {
        throw new Error("Persistence layer not configured.");
      },
    };
  }

  const dataDir =
    process.env.PASTEBIN_DATA_DIR || path.join(process.cwd(), ".data");
  return createLocalFileStore(dataDir);
}

export const storage: PasteStore = {
  ping: () => resolveStore().ping(),
  create: (params) => resolveStore().create(params),
  consumeView: (id, nowMs) => resolveStore().consumeView(id, nowMs),
  checkStatus: (id, nowMs) => resolveStore().checkStatus(id, nowMs),
};
