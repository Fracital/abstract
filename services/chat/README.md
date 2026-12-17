# Abstract Chat — local Valkyrie adaptation

A focused text-chat integration, not a full Valkyrie fork. The existing Abstract
React app supplies original branding/UI; a separate Go service supplies accounts,
three shared public channels, persistent PostgreSQL history (50-message cursor
pages), Redis-backed sessions/rate limits and Redis pub/sub live delivery via SSE.
No Discord logos, proprietary assets, external auth, email, S3 or hosted services.

## Attribution and adaptation boundary

Upstream: https://github.com/sentrionic/Valkyrie

Reviewed revision: `5daec722cd195504bac8c44c8e65a1190b66699e`.
MIT license verified through GitHub; the complete notice is in `LICENSE.valkyrie`
(Copyright 2021 sentrionic). `password.go` adapts upstream
`server/service/password.go`, retaining the scrypt hash format and adding strict
format checking/constant-time comparison. The channel/user/message model and
Go + PostgreSQL + Redis architecture are adapted into a smaller, newly written
service. This is **not** upstream API/database compatible. Existing Valkyrie
accounts/databases must not be pointed at this service.

Rather than bringing in the obsolete Gin/GORM/AWS/frontend dependency tree, this
adaptation uses Go's HTTP router, pgx v5, go-redis v9 and updated x/crypto.
The application's existing React/TypeScript versions are unchanged.
Guild management, private channels, DMs, uploads, voice, presence, moderation,
password reset, and message editing/deletion are not included. All registered
users can read/write all three channels. Redis restart signs users out; message
and account data remain in the PostgreSQL named volume.

## Run locally

Requires Go 1.25+, Docker Compose, and the existing app's Node/npm dependencies.
From the repository root, `npm run dev` starts PostgreSQL/Redis with Docker Compose,
builds and starts the Go chat service, and starts Vite. Docker must be running.
The chat Origin follows Vite's actual selected port (including automatic fallback).
`--host`, `--port`, and `--strictPort` are supported after `--`.
Ctrl+C stops Vite and Go; database containers remain running and data is retained.
Set `CHAT_ORIGIN` explicitly when accessing through a non-local hostname.

For local browsers blocked by the existing WAF:

```bash
WAF_DISABLE=1 npm run dev -- --host 127.0.0.1 --port 5173 --strictPort
```

The existing app WAF rejects automated/local test browsers; `WAF_DISABLE=1`
disables it only for this loopback-bound development process. Do not use that
override on publicly exposed servers. The chat service's own authentication and
Origin checks remain enabled.

Open **http://localhost:5173**, select **Chat** in the navigation, and create an
account. Use a private browser window or a different browser for a second user.
The login is separate from Abstract's profile/settings. Usernames are normalized
to lowercase (3–32 letters/digits/underscore/hyphen); passwords need 10–128 bytes.

`services/chat/.env.example` documents all settings; Go does not automatically
load dotenv files. Export variables explicitly if customizing. Use exactly the
same origin (scheme/host/port) in your browser and `CHAT_ORIGIN`. If Vite uses a
different port, authentication will correctly reject it until that origin is
configured. Vite dev and preview proxy `/chat-api` to `127.0.0.1:8091`; for preview
set `CHAT_ORIGIN=http://localhost:4173`. `npm start`/the production Node server
is deliberately unchanged: this is a **local-only** integration, not deployment
configuration. Do not expose these development credentials or ports publicly.

The service listens only on loopback by default. PostgreSQL/Redis Compose ports
also bind only to loopback. Cookies are HttpOnly/SameSite=Strict; mutating requests
require the configured Origin. HTTP is allowed only for local development.
Messages render as text, never HTML. Pub/sub is best-effort; reconnect and a
15-second refresh recover the latest 50 persisted messages; use Load older to
retrieve longer gaps. A failed send preserves the draft. There is no offline queue.

Health: `curl http://127.0.0.1:8091/chat-api/health`.
If chat is unavailable, ensure both containers are healthy and the Go service is
running. Port conflicts: change Compose host ports and corresponding Go variables.
The chat proxy target is fixed in `vite.config.ts` if changing the Go port.

Stop Go/Vite with Ctrl+C and stop containers without deleting messages:

```bash
docker compose -f services/chat/compose.yaml down
```

Do **not** add `--volumes` unless deliberately deleting local chat data.

## Validation

```bash
npm run build
cd services/chat
go test ./...
# Create an isolated database once, in this project's local container only:
docker compose exec -T postgres createdb -U abstract_chat abstract_chat_test
CHAT_TEST_DATABASE_URL='postgres://abstract_chat:local-chat-only@127.0.0.1:55432/abstract_chat_test?sslmode=disable' go test -race ./...
```

Without `CHAT_TEST_DATABASE_URL`, the integration test explicitly skips. With it,
it checks two independent accounts, live delivery, persisted history/cursor,
auth enforcement, message validation, logout and cross-origin rejection. It
cleans up its own accounts/messages; never use a production/shared database.
The Redis auth rate limit is shared (30 attempts/minute) for this local service;
repeated test runs may need a one-minute pause.
