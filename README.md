# Pastebin-Lite

A lightweight Pastebin-like web application built with Next.js (App Router, TypeScript). Users can create text pastes with optional time-based expiration (TTL) and view-count limits, receive a shareable link, and view pastes safely in the browser or via JSON API.

## Persistence Layer

This application uses **Redis** as its primary serverless persistence layer, with support for:

1. **Upstash Redis / Vercel KV** (`UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN`, or `KV_REST_API_URL` + `KV_REST_API_TOKEN`) via `@upstash/redis` over HTTP REST — zero cold-start connection pool issues and zero manual database migrations required.
2. **Standard Redis** (`REDIS_URL`) via `ioredis` for self-hosted or Docker-based Redis deployments.
3. **Local File-Backed Store** (used automatically in local development when no Redis environment variables are set and not running on Vercel): stores paste records as JSON files under `.data/` with exclusive directory-based file locking (`fs.mkdir`/`fs.rmdir`) so state survives across requests and restarts without relying on mutable in-memory globals.

### Atomic Constraints & Deterministic Time

- **Atomic view counting:** On Redis, reading a paste, validating TTL, checking `max_views`, and incrementing the view counter execute inside a single **Lua script (`EVAL`)**. Under concurrent requests, views are never over-served and `remaining_views` never becomes negative.
- **Deterministic testing (`TEST_MODE=1`):** When `TEST_MODE=1` is set, the `x-test-now-ms` request header (epoch milliseconds) is used as the current time for expiry checks, and native Redis key expiration is skipped so past/future test timestamps behave deterministically.

## Running Locally

### Prerequisites

- Node.js 20+ and npm

### Setup & Start

1. Install dependencies:

```bash
npm install
```

2. (Optional) Configure environment variables in `.env.local` if you want to connect to Upstash Redis or a Redis server (see `.env.example`). If omitted locally, the app automatically uses the file-backed store in `.data/`.

3. Run in development mode:

```bash
npm run dev
```

Or build and run the production server:

```bash
npm run build
npm start
```

### Running Automated Tests

Build the app and run the end-to-end test suite:

```bash
npm run build
npm test
```

## API Overview

- `GET /api/healthz` — Returns `200` JSON (`{ "ok": true }`) reflecting persistence health.
- `POST /api/pastes` — Creates a paste (`content`, optional `ttl_seconds >= 1`, optional `max_views >= 1`, optional `start_timer_on_open` boolean) and returns `{ "id", "url" }`.
- `GET /api/pastes/:id` — Atomically consumes one view and returns `{ "content", "remaining_views", "expires_at" }`, or `404` JSON if missing/expired/exhausted.
- `GET /api/pastes/:id/status` — Non-consuming availability check returning `{ "available", "remaining_views", "expires_at", "timer_started", "ttl_seconds", "server_now_ms" }`.
- `GET /p/:id` — Renders the paste safely as HTML (`200`), or returns `404` if unavailable.

## Deploying on Vercel

1. Push this repository to a public GitHub repository and import it into Vercel.
2. Add an **Upstash Redis** integration from the Vercel Marketplace (or configure `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` / `KV_REST_API_URL` and `KV_REST_API_TOKEN` in Vercel Project Settings → Environment Variables).
3. (Optional, required for deterministic `x-test-now-ms` automated tests) Set `TEST_MODE=1` in Vercel Environment Variables.
4. Redeploy and verify `GET /api/healthz` returns `{"ok":true}`.

## Design Decisions

- **No client-side prefetching of `/p/:id`:** The shareable link on the home page uses a standard `<a>` element rather than Next.js `<Link>` so browser prefetching does not accidentally consume a view before the user opens the paste.
- **Safe HTML rendering:** Paste content is rendered inside a `<pre>` element via React JSX text interpolation without `dangerouslySetInnerHTML`, preventing script execution.
- **No hardcoded URLs:** Shareable paste URLs are derived dynamically from incoming request headers (`x-forwarded-proto`, `x-forwarded-host`, `host`).
- **No caching:** API responses and `/p/[id]` disable Next.js/CDN caching (`force-dynamic` and `Cache-Control: no-store`) so view limits and TTL constraints remain strictly consistent.
