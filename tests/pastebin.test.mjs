import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";

let serverProc;
let baseUrl;
let tempDataDir;

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      srv.close(() => resolve(addr.port));
    });
  });
}

async function waitForServer(url, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${url}/api/healthz`);
      if (res.ok) {
        return;
      }
    } catch {
      // Server not ready yet.
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Server did not become ready within ${timeoutMs}ms`);
}

before(async () => {
  const port = await getFreePort();
  baseUrl = `http://127.0.0.1:${port}`;
  tempDataDir = await fs.mkdtemp(path.join(os.tmpdir(), "pastebin-test-"));

  const nextBin = path.join(
    process.cwd(),
    "node_modules",
    "next",
    "dist",
    "bin",
    "next"
  );

  serverProc = spawn(process.execPath, [nextBin, "start", "-H", "127.0.0.1", "-p", String(port)], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      TEST_MODE: "1",
      PASTEBIN_DATA_DIR: tempDataDir,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  await waitForServer(baseUrl);
});

after(async () => {
  if (serverProc && !serverProc.killed) {
    serverProc.kill("SIGTERM");
    await new Promise((resolve) => {
      serverProc.once("exit", resolve);
      setTimeout(resolve, 3000);
    });
  }
  if (tempDataDir) {
    await fs.rm(tempDataDir, { recursive: true, force: true });
  }
});

test("GET /api/healthz returns 200 JSON { ok: true }", async () => {
  const res = await fetch(`${baseUrl}/api/healthz`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type") ?? "", /application\/json/);
  const body = await res.json();
  assert.deepEqual(body, { ok: true });
});

test("Paste creation, API fetch, and safe HTML rendering", async () => {
  const xssContent = '<script>window.__xss=true</script>Hello & "world"';
  const createRes = await fetch(`${baseUrl}/api/pastes`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ content: xssContent }),
  });
  assert.equal(createRes.status, 201);
  assert.match(createRes.headers.get("content-type") ?? "", /application\/json/);

  const created = await createRes.json();
  assert.ok(typeof created.id === "string" && created.id.length > 0);
  assert.equal(created.url, `${baseUrl}/p/${created.id}`);

  const apiRes = await fetch(`${baseUrl}/api/pastes/${created.id}`);
  assert.equal(apiRes.status, 200);
  assert.match(apiRes.headers.get("content-type") ?? "", /application\/json/);
  const apiData = await apiRes.json();
  assert.deepEqual(apiData, {
    content: xssContent,
    remaining_views: null,
    expires_at: null,
  });

  const htmlRes = await fetch(created.url);
  assert.equal(htmlRes.status, 200);
  assert.match(htmlRes.headers.get("content-type") ?? "", /text\/html/);
  const html = await htmlRes.text();
  assert.ok(!html.includes("<script>window.__xss=true</script>"));
  assert.ok(html.includes("&lt;script&gt;window.__xss=true&lt;/script&gt;"));
});

test("View limits enforce max_views=1 and max_views=2", async () => {
  // max_views = 1
  const createOne = await fetch(`${baseUrl}/api/pastes`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ content: "one view only", max_views: 1 }),
  });
  const pasteOne = await createOne.json();

  const fetch1 = await fetch(`${baseUrl}/api/pastes/${pasteOne.id}`);
  assert.equal(fetch1.status, 200);
  const data1 = await fetch1.json();
  assert.equal(data1.remaining_views, 0);

  const fetch2 = await fetch(`${baseUrl}/api/pastes/${pasteOne.id}`);
  assert.equal(fetch2.status, 404);
  assert.match(fetch2.headers.get("content-type") ?? "", /application\/json/);

  const htmlMissing = await fetch(pasteOne.url);
  assert.equal(htmlMissing.status, 404);

  // max_views = 2
  const createTwo = await fetch(`${baseUrl}/api/pastes`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ content: "two views", max_views: 2 }),
  });
  const pasteTwo = await createTwo.json();

  const a = await fetch(`${baseUrl}/api/pastes/${pasteTwo.id}`);
  assert.equal(a.status, 200);
  assert.equal((await a.json()).remaining_views, 1);

  const b = await fetch(`${baseUrl}/api/pastes/${pasteTwo.id}`);
  assert.equal(b.status, 200);
  assert.equal((await b.json()).remaining_views, 0);

  const c = await fetch(`${baseUrl}/api/pastes/${pasteTwo.id}`);
  assert.equal(c.status, 404);
});

test("TTL deterministic expiry using x-test-now-ms", async () => {
  const t0 = 1700000000000;
  const createRes = await fetch(`${baseUrl}/api/pastes`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-test-now-ms": String(t0),
    },
    body: JSON.stringify({ content: "ttl paste", ttl_seconds: 60 }),
  });
  assert.equal(createRes.status, 201);
  const { id } = await createRes.json();

  const beforeExpiry = await fetch(`${baseUrl}/api/pastes/${id}`, {
    headers: { "x-test-now-ms": String(t0 + 59999) },
  });
  assert.equal(beforeExpiry.status, 200);
  const payload = await beforeExpiry.json();
  assert.equal(payload.content, "ttl paste");
  assert.equal(payload.expires_at, new Date(t0 + 60000).toISOString());

  const atExpiry = await fetch(`${baseUrl}/api/pastes/${id}`, {
    headers: { "x-test-now-ms": String(t0 + 60000) },
  });
  assert.equal(atExpiry.status, 404);

  const htmlExpired = await fetch(`${baseUrl}/p/${id}`, {
    headers: { "x-test-now-ms": String(t0 + 60000) },
  });
  assert.equal(htmlExpired.status, 404);
});

test("Combined constraints trigger whichever comes first", async () => {
  const t0 = 1700000000000;

  // View limit triggers before TTL
  const res1 = await fetch(`${baseUrl}/api/pastes`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-test-now-ms": String(t0),
    },
    body: JSON.stringify({
      content: "combined 1",
      ttl_seconds: 60,
      max_views: 1,
    }),
  });
  const p1 = await res1.json();
  const ok1 = await fetch(`${baseUrl}/api/pastes/${p1.id}`, {
    headers: { "x-test-now-ms": String(t0 + 1000) },
  });
  assert.equal(ok1.status, 200);
  const exhausted = await fetch(`${baseUrl}/api/pastes/${p1.id}`, {
    headers: { "x-test-now-ms": String(t0 + 2000) },
  });
  assert.equal(exhausted.status, 404);

  // TTL triggers before view limit
  const res2 = await fetch(`${baseUrl}/api/pastes`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-test-now-ms": String(t0),
    },
    body: JSON.stringify({
      content: "combined 2",
      ttl_seconds: 30,
      max_views: 5,
    }),
  });
  const p2 = await res2.json();
  const ok2 = await fetch(`${baseUrl}/api/pastes/${p2.id}`, {
    headers: { "x-test-now-ms": String(t0 + 10000) },
  });
  assert.equal(ok2.status, 200);
  assert.equal((await ok2.json()).remaining_views, 4);

  const expired = await fetch(`${baseUrl}/api/pastes/${p2.id}`, {
    headers: { "x-test-now-ms": String(t0 + 30000) },
  });
  assert.equal(expired.status, 404);
});

test("Invalid inputs return 4xx JSON and missing pastes return 404", async () => {
  const invalidPayloads = [
    {},
    { content: "" },
    { content: "   " },
    { content: 123 },
    { content: "valid", ttl_seconds: 0 },
    { content: "valid", ttl_seconds: -5 },
    { content: "valid", ttl_seconds: 1.5 },
    { content: "valid", ttl_seconds: "60" },
    { content: "valid", ttl_seconds: null },
    { content: "valid", max_views: 0 },
    { content: "valid", max_views: -1 },
    { content: "valid", max_views: 2.2 },
    { content: "valid", max_views: "3" },
    { content: "valid", max_views: null },
  ];

  for (const payload of invalidPayloads) {
    const res = await fetch(`${baseUrl}/api/pastes`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    assert.ok(res.status >= 400 && res.status < 500, `Expected 4xx for ${JSON.stringify(payload)}, got ${res.status}`);
    assert.match(res.headers.get("content-type") ?? "", /application\/json/);
    const errBody = await res.json();
    assert.ok(typeof errBody.error === "string" && errBody.error.length > 0);
  }

  const badJsonRes = await fetch(`${baseUrl}/api/pastes`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{not valid json",
  });
  assert.equal(badJsonRes.status, 400);

  const missingApi = await fetch(`${baseUrl}/api/pastes/nonexistent-id-123`);
  assert.equal(missingApi.status, 404);
  assert.match(missingApi.headers.get("content-type") ?? "", /application\/json/);

  const missingHtml = await fetch(`${baseUrl}/p/nonexistent-id-123`);
  assert.equal(missingHtml.status, 404);
  const missingHtmlBody = await missingHtml.text();
  assert.ok(missingHtmlBody.includes("This paste is no longer available"));

  const homeRes = await fetch(`${baseUrl}/`);
  assert.equal(homeRes.status, 200);
  const homeHtml = await homeRes.text();
  assert.ok(homeHtml.includes("Create Shareable Paste"));
});

test("Concurrent requests never over-serve or produce negative remaining_views", async () => {
  const createRes = await fetch(`${baseUrl}/api/pastes`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ content: "concurrent test", max_views: 5 }),
  });
  const { id } = await createRes.json();

  const responses = await Promise.all(
    Array.from({ length: 20 }, () => fetch(`${baseUrl}/api/pastes/${id}`))
  );

  const statuses = responses.map((r) => r.status);
  const okResponses = responses.filter((r) => r.status === 200);
  const notFoundResponses = responses.filter((r) => r.status === 404);

  assert.equal(okResponses.length, 5, `Expected 5 successes, got statuses: ${statuses.join(",")}`);
  assert.equal(notFoundResponses.length, 15);

  const bodies = await Promise.all(okResponses.map((r) => r.json()));
  const remaining = bodies.map((b) => b.remaining_views).sort((a, b) => a - b);
  assert.deepEqual(remaining, [0, 1, 2, 3, 4]);
});

test("Status endpoint is non-consuming and final view purges stored paste", async () => {
  const createRes = await fetch(`${baseUrl}/api/pastes`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ content: "auto purge test", max_views: 2 }),
  });
  const { id } = await createRes.json();

  // Status checks must not consume views.
  const s1 = await (await fetch(`${baseUrl}/api/pastes/${id}/status`)).json();
  const s2 = await (await fetch(`${baseUrl}/api/pastes/${id}/status`)).json();
  assert.equal(s1.available, true);
  assert.equal(s1.remaining_views, 2);
  assert.equal(s2.available, true);
  assert.equal(s2.remaining_views, 2);

  // Consume view 1 -> 1 remaining.
  const v1 = await fetch(`${baseUrl}/api/pastes/${id}`);
  assert.equal(v1.status, 200);
  assert.equal((await v1.json()).remaining_views, 1);

  const s3 = await (await fetch(`${baseUrl}/api/pastes/${id}/status`)).json();
  assert.equal(s3.available, true);
  assert.equal(s3.remaining_views, 1);

  // Consume final view -> 0 remaining and file is purged from storage immediately.
  const v2 = await fetch(`${baseUrl}/api/pastes/${id}`);
  assert.equal(v2.status, 200);
  assert.equal((await v2.json()).remaining_views, 0);

  const s4 = await (await fetch(`${baseUrl}/api/pastes/${id}/status`)).json();
  assert.equal(s4.available, false);

  await assert.rejects(
    () => fs.access(path.join(tempDataDir, "pastes", `${id}.json`)),
    { code: "ENOENT" }
  );
});

test("start_timer_on_open arms TTL until first open and persists across requests", async () => {
  const t0 = 1700000000000;
  const createRes = await fetch(`${baseUrl}/api/pastes`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-test-now-ms": String(t0),
    },
    body: JSON.stringify({
      content: "delayed timer paste",
      ttl_seconds: 60,
      start_timer_on_open: true,
    }),
  });
  assert.equal(createRes.status, 201);
  const { id } = await createRes.json();

  // Even far past t0 + 60s, unopened paste remains armed and available.
  const t1 = t0 + 500_000;
  const beforeOpenStatus = await (
    await fetch(`${baseUrl}/api/pastes/${id}/status`, {
      headers: { "x-test-now-ms": String(t1) },
    })
  ).json();
  assert.equal(beforeOpenStatus.available, true);
  assert.equal(beforeOpenStatus.timer_started, false);
  assert.equal(beforeOpenStatus.expires_at, null);

  // First open starts the 60-second timer at t1.
  const firstOpen = await fetch(`${baseUrl}/api/pastes/${id}`, {
    headers: { "x-test-now-ms": String(t1) },
  });
  assert.equal(firstOpen.status, 200);
  const openBody = await firstOpen.json();
  assert.equal(openBody.content, "delayed timer paste");
  assert.equal(openBody.expires_at, new Date(t1 + 60_000).toISOString());

  // Status now reflects the running server-side deadline.
  const startedStatus = await (
    await fetch(`${baseUrl}/api/pastes/${id}/status`, {
      headers: { "x-test-now-ms": String(t1 + 30_000) },
    })
  ).json();
  assert.equal(startedStatus.available, true);
  assert.equal(startedStatus.timer_started, true);
  assert.equal(startedStatus.expires_at, new Date(t1 + 60_000).toISOString());

  // Still valid at t1 + 59.999s, expired at t1 + 60s.
  const justBefore = await fetch(`${baseUrl}/api/pastes/${id}`, {
    headers: { "x-test-now-ms": String(t1 + 59_999) },
  });
  assert.equal(justBefore.status, 200);

  const atExpiry = await fetch(`${baseUrl}/api/pastes/${id}`, {
    headers: { "x-test-now-ms": String(t1 + 60_000) },
  });
  assert.equal(atExpiry.status, 404);

  // Invalid boolean check.
  const invalidToggle = await fetch(`${baseUrl}/api/pastes`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      content: "bad toggle",
      ttl_seconds: 60,
      start_timer_on_open: "yes",
    }),
  });
  assert.equal(invalidToggle.status, 400);
});
