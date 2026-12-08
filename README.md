# Pastebin-Lite

A production-ready Pastebin-like web application built with **Next.js (App Router, TypeScript)**. Users can create text pastes with optional **time-to-live (TTL)** expiration and **view-count limits**, share a generated link, and view pastes safely in the browser or through a JSON API.

## Key Capabilities

- **Arbitrary Text Pastes & Shareable Links:** Create pastes via the web UI or `POST /api/pastes` and retrieve a shareable `/p/:id` URL derived dynamically from incoming request headers.
- **Time-Based Expiry (TTL) & View-Count Limits:** Enforce either constraint independently or combine both—whichever threshold triggers first permanently disables the paste.
- **Optional Start-Timer-on-Open Mode:** Arm a paste's TTL until its first open (`start_timer_on_open: true`), then keep the server-side countdown running continuously even if browser tabs or windows are closed.
- **Live Auto-Deletion Without Page Refresh:** Open tabs synchronize via `BroadcastChannel`, non-consuming status checks, and a background-safe Web Worker timer (`startBackgroundSafeTimer`) so expired or exhausted pastes wipe immediately from the UI without reloading.
- **Concurrency-Safe & Zero Negative Views:** Atomic server-side view checks and increments guarantee concurrent bursts never over-serve a paste or produce negative `remaining_views`.
- **Safe HTML Rendering:** Paste content renders inside a `<pre>` element via React JSX text escaping (no `dangerouslySetInnerHTML`), preventing script execution.

---

## Persistence Layer

This application uses **Redis** as its serverless persistence backend, with automatic fallback for zero-setup local development ([`src/lib/storage.ts`](src/lib/storage.ts)):

1. **Upstash Redis / Vercel KV (Production Serverless Default):** Uses `@upstash/redis` over HTTP REST when `UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN` (or `KV_REST_API_URL` + `KV_REST_API_TOKEN`) are configured. Uses `automaticDeserialization: false` so JSON/numeric paste content is preserved verbatim as strings, requires zero manual database migrations, and avoids TCP connection-pool exhaustion across serverless invocations.
2. **Standard Redis (`REDIS_URL`):** Uses `ioredis` (loaded lazily and marked external in `next.config.ts`) for self-hosted or Docker Redis instances.
3. **Local File-Backed Store (Local Development Fallback):** When running outside Vercel (`VERCEL !== "1"`) without Redis environment variables, paste records are stored under `.data/pastes/<id>.json` with exclusive directory-based locking (`fs.mkdir` / `fs.rmdir` under `.data/locks/`) so state survives across requests and server restarts without relying on global mutable in-memory objects.

### Atomicity & Cleanup

- **Atomic Redis Lua Scripts:** Both `consumeView` (`CONSUME_PASTE_LUA`) and `checkStatus` (`CHECK_STATUS_LUA`) execute inside single Redis `EVAL` scripts.
- **Immediate Purge:** When `max_views` reaches `0` remaining views, the stored paste record is deleted immediately (`DEL` in Redis / `fs.unlink` on disk). Outside `TEST_MODE=1`, TTL-expired records are also purged via Redis `PEXPIRE`, unref'd local cleanup timers, and on-access cleanup.

### Deterministic Time (`TEST_MODE=1`)

When `TEST_MODE=1` is set ([`src/lib/time.ts`](src/lib/time.ts)):
- If the request includes `x-test-now-ms: <milliseconds since epoch>`, `getNowMs()` uses that timestamp for expiry evaluation.
- If the header is omitted, real system time (`Date.now()`) is used.
- Native Redis `PEXPIRE` and eager expired-file deletion are bypassed in `TEST_MODE=1` so automated tests shifting `x-test-now-ms` forward or backward remain deterministic.

---

## Running Locally

### Prerequisites

- **Node.js 20+** (verified on Node 22) and **npm**

### Install & Run

1. Install dependencies:

   ```bash
   npm install
   ```

2. *(Optional)* Create `.env.local` based on [`.env.example`](.env.example) if you want to test against Upstash Redis or a Redis server locally. If omitted, the local file-backed store under `.data/` is used automatically.

3. Start the development server:

   ```bash
   npm run dev
   ```

4. Or build and start the production server:

   ```bash
   npm run build
   npm start
   ```

### Scripts & Automated Tests

| Command | Purpose |
| :--- | :--- |
| `npm run dev` | Start Next.js development server (`next dev --turbopack`) |
| `npm run build` | Build production bundle (`next build --turbopack`) |
| `npm start` | Start production server (`next start`) |
| `npm run lint` | Run ESLint across the repository |
| `npm test` | Run end-to-end integration tests (`node --test tests/*.test.mjs`) against `next start` |

To run the full verification suite locally:

```bash
npm run lint
npm run build
npx tsc --noEmit
npm test
```

*(Note: If switching from `npm run dev` to `npm run build` locally on Windows, remove `.next` first if stale dev chunks exist.)*

---

## Environment Variables

| Variable | Required on Vercel | Description |
| :--- | :--- | :--- |
| `UPSTASH_REDIS_REST_URL` | Yes *(or `KV_REST_API_URL`)* | Upstash Redis REST endpoint URL |
| `UPSTASH_REDIS_REST_TOKEN` | Yes *(or `KV_REST_API_TOKEN`)* | Upstash Redis REST token |
| `KV_REST_API_URL` | Alternative to Upstash vars | Vercel KV REST endpoint URL (auto-set by Vercel Upstash integration) |
| `KV_REST_API_TOKEN` | Alternative to Upstash vars | Vercel KV REST token (auto-set by Vercel Upstash integration) |
| `TEST_MODE` | Set to `1` for automated grading | Enables `x-test-now-ms` header override for deterministic TTL testing |
| `REDIS_URL` | No | Standard `redis://` / `rediss://` TCP URL fallback when REST vars are absent |
| `PASTEBIN_DATA_DIR` | No (Local only) | Custom directory path for local file-backed storage (defaults to `.data/`) |

---

## API Reference

### `GET /api/healthz`
Checks connectivity to the configured persistence layer.
- **Response (`200` JSON):**
  ```json
  { "ok": true }
  ```

### `POST /api/pastes`
Creates a new paste.
- **Request Body (`application/json`):**
  ```json
  {
    "content": "string",
    "ttl_seconds": 60,
    "max_views": 5,
    "start_timer_on_open": false
  }
  ```
  - `content` *(required)*: non-empty string
  - `ttl_seconds` *(optional)*: integer `>= 1`
  - `max_views` *(optional)*: integer `>= 1`
  - `start_timer_on_open` *(optional)*: boolean (default `false`; arms `ttl_seconds` until the first view)
- **Success Response (`201` JSON):**
  ```json
  {
    "id": "aB3dE6gH9jK",
    "url": "https://<your-domain>/p/aB3dE6gH9jK"
  }
  ```
- **Error Response (`400` JSON):** `{ "error": "..." }`

### `GET /api/pastes/:id`
Atomically consumes one view and returns the paste payload.
- **Success Response (`200` JSON):**
  ```json
  {
    "content": "string",
    "remaining_views": 4,
    "expires_at": "2026-01-01T00:00:00.000Z"
  }
  ```
  - `remaining_views` is `null` if unlimited.
  - `expires_at` is `null` if no TTL was set (or until opened when `start_timer_on_open` was enabled).
- **Unavailable Response (`404` JSON):** Returned when missing, expired, or view-limit exceeded.

### `GET /api/pastes/:id/status`
Non-consuming availability check used by the UI for real-time countdown alignment and cross-tab sync without decrementing `remaining_views`.
- **Response (`200` JSON):**
  ```json
  {
    "available": true,
    "remaining_views": 4,
    "expires_at": "2026-01-01T00:00:00.000Z",
    "timer_started": true,
    "ttl_seconds": 60,
    "server_now_ms": 1767225540000
  }
  ```
  Returns `{ "available": false }` when unavailable.

### `GET /p/:id`
Server-rendered HTML view (`200`) displaying the escaped paste content inside `<pre>`, remaining views, and live synced countdown; returns HTTP `404` when unavailable.

---

## Deploying on Vercel

1. Push the repository to a public GitHub repository and import it in Vercel (**Root Directory:** `./`, **Framework Preset:** `Next.js`).
2. Attach **Upstash for Redis** from Vercel **Storage / Marketplace**, or manually add `KV_REST_API_URL` + `KV_REST_API_TOKEN` (or `UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN`) in **Settings → Environment Variables**.
3. Add `TEST_MODE` = `1` in **Settings → Environment Variables** if deterministic `x-test-now-ms` testing will run against the deployment.
4. Deploy (or redeploy after adding variables) and confirm `https://<your-app>.vercel.app/api/healthz` returns `{"ok":true}`.

---

## Project Structure

```text
├── .env.example                          # Documented environment variable template
├── next.config.ts                        # Next.js config (serverExternalPackages for Redis)
├── package.json                          # Dependencies, Node >=20 engine, scripts
├── vercel.json                           # Build commands & no-store Cache-Control headers
├── tests/
│   └── pastebin.test.mjs                 # End-to-end test suite (9 integration tests)
└── src/
    ├── app/
    │   ├── api/
    │   │   ├── healthz/route.ts          # GET /api/healthz
    │   │   └── pastes/
    │   │       ├── route.ts              # POST /api/pastes
    │   │       └── [id]/
    │   │           ├── route.ts          # GET /api/pastes/:id
    │   │           └── status/route.ts   # GET /api/pastes/:id/status
    │   ├── p/[id]/
    │   │   ├── page.tsx                  # GET /p/:id server-rendered viewer
    │   │   └── not-found.tsx             # HTTP 404 unavailable paste screen
    │   ├── globals.css                   # Glassmorphism, Soft UI & Liquid Glass theme
    │   ├── layout.tsx                    # Root shell, aurora backdrop, interactive cursor
    │   └── page.tsx                      # Home page & architecture overview
    ├── components/
    │   ├── CopyButton.tsx                # Clipboard copy control with feedback animation
    │   ├── CreatePasteForm.tsx           # IDE-style composer, presets & live status card
    │   ├── InteractiveCursor.tsx         # Fine-pointer liquid-glass cursor & card glow
    │   ├── Navbar.tsx                    # Top navigation bar
    │   └── PasteViewer.tsx               # Reader toolbar, line numbers & live auto-delete
    └── lib/
        ├── clientTimer.ts                # Web Worker timer, deadline sync & formatters
        ├── storage.ts                    # Upstash/ioredis Lua & local file-lock stores
        ├── time.ts                       # TEST_MODE=1 / x-test-now-ms clock utility
        ├── url.ts                        # Request-origin URL builder
        └── validation.ts                 # Payload validation for POST /api/pastes
```

## Design Decisions

- **No Prefetch View Burn:** The shareable link on the home page uses a standard `<a>` tag rather than Next.js `<Link>` so automatic browser prefetching never consumes a view prematurely.
- **Zero Caching:** Dynamic route exports (`export const dynamic = "force-dynamic"`), `Cache-Control: no-store` response headers, and `vercel.json` header rules prevent edge/browser caches from serving expired or exhausted pastes.
- **No Hardcoded URLs or Secrets:** Origins are computed dynamically from `x-forwarded-proto`, `x-forwarded-host`, and `host` headers, and no credentials are stored in the repository.
- **Synchronized Cross-Page Countdown:** Both the creation banner and `/p/:id` reader scale the TTL bar by `ttl_seconds * 1000` and align client deadlines via `resolveClientDeadlineMs()` + `BroadcastChannel`, keeping integer-second timers synced without refresh.
