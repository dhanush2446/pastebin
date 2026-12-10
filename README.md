# Pastebin

A lightweight Pastebin-like web application built with Next.js (App Router, TypeScript). Users can create text pastes with optional time-to-live (TTL) expiration and view-count limits, receive a shareable `/p/:id` link, and view pastes safely in the browser or via JSON API.

## Persistence Layer

This application uses **Redis** as its serverless persistence backend:

- **Upstash Redis / Vercel KV (`UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN`, or `KV_REST_API_URL` + `KV_REST_API_TOKEN`):** Connects via `@upstash/redis` over HTTP REST with zero cold-start connection-pooling issues and no manual database migrations.
- **Standard Redis (`REDIS_URL`):** Connects via `ioredis` when a standard Redis TCP URL is provided.
- **Local Development Fallback:** When running locally outside Vercel without Redis environment variables configured, pastes are stored as JSON files under `.data/` using exclusive directory-based locking (`fs.mkdir` / `fs.rmdir`) rather than mutable in-memory state.

On Redis, paste retrieval, TTL validation, and view-count updates run atomically inside a Lua `EVAL` script so concurrent requests never over-serve pastes or produce negative remaining view counts. When `TEST_MODE=1` is set, the `x-test-now-ms` header controls deterministic TTL expiry.

## Running the Project Locally

### Prerequisites

- Node.js 20+ and npm

### Setup & Start

1. Install dependencies:

```bash
npm install
```

2. *(Optional)* Create `.env.local` and provide Redis credentials (`UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN`, `KV_REST_API_URL` + `KV_REST_API_TOKEN`, or `REDIS_URL`) to run against Upstash or Redis locally. Otherwise, the local file-backed store in `.data/` is used automatically.

3. Start the development server:

```bash
npm run dev
```

Or build and start the production server:

```bash
npm run build
npm start
```

4. Run linting and build checks:

```bash
npm run lint
npm run build
```
