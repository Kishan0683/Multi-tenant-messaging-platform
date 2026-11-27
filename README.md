# Multi-tenant messaging API

An Express REST API for creating messages, reading tenant-scoped conversation history, and simulating provider status events. PostgreSQL stores messages and webhook outcomes. Messages start in `QUEUED` and change status through the local webhook.

The project uses Node.js 22, JavaScript ES modules, Express, PostgreSQL 16 with `pg`, Zod, Pino, dotenv, Helmet, Vitest, Supertest, ESLint, and Prettier.

## Local setup

Install Node.js 22.13 or newer within the 22.x release line and PostgreSQL 16, including its command-line tools. Run these commands from the project root. The database commands assume a running local PostgreSQL server and an administrator who can create roles and databases. For a custom administrative connection, pass `-h`, `-p`, and `-U` to each database command as needed.

```sh
npm ci
cp .env.example .env
createuser --pwprompt messaging
createdb --owner=messaging messaging
createdb --owner=messaging messaging_test
```

Edit `.env` and replace the password placeholders with the chosen password. Percent-encode any URL-reserved characters in the connection URLs. If the server uses a different port or host, update both `DATABASE_URL` and `TEST_DATABASE_URL`. The local service uses `PORT=3000` in the examples. If that port is occupied, change it in `.env` and in any curl and Postman base URLs you use. Generate a cursor signing secret with `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`.

```sh
npm run migrate
npm start
```

Use `npm run dev` for watch mode. Migration runs are repeatable and serialized with a PostgreSQL advisory lock. Start the HTTP server after applying migrations. It listens on `127.0.0.1` by default. Set `BIND_HOST` deliberately when the service needs to listen on another address.

| Variable                                            | Purpose                                                             |
| --------------------------------------------------- | ------------------------------------------------------------------- |
| `BIND_HOST`                                         | HTTP bind address, defaults to `127.0.0.1`                          |
| `PORT`                                              | HTTP listening port                                                 |
| `DATABASE_URL`                                      | PostgreSQL URL with an explicit host or socket and database name    |
| `TEST_DATABASE_URL`                                 | Dedicated PostgreSQL URL for integration tests                      |
| `CURSOR_SECRET`                                     | Stable signing secret of at least 32 characters, shared by replicas |
| `LOG_LEVEL`                                         | Pino level, defaults to `info`                                      |
| `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB` | Compose database initialization settings                            |
| `DOCKER_DATABASE_URL`                               | Application database URL within Compose, using the `db` hostname    |

## Docker Compose

Copy `.env.example` to `.env` if needed. Set `POSTGRES_PASSWORD` and the corresponding password in `DOCKER_DATABASE_URL`. Set `CURSOR_SECRET` as above. Compose listens on the API container’s network interfaces, publishes only to host loopback, and keeps PostgreSQL on the Compose network. Other containers on that network can reach the API.

```sh
docker compose up --build -d --wait
docker compose ps -a
docker compose logs migrate
curl -fsS http://localhost:3000/health
docker compose down
```

Compose waits for PostgreSQL health and a successful one-shot migration before starting the API. The named volume persists across `docker compose down`. To run migrations separately, use `docker compose run --rm migrate`.

## Tests and checks

```sh
npm test
npm run test:unit
npm run lint
npm run format:check
```

Integration tests use a real PostgreSQL database and require `TEST_DATABASE_URL`. Its database name must end in `_test`, and its role must be able to create schemas. The suite verifies the connected database and pins its search path to a uniquely named schema before applying migrations. It truncates only tables in that schema and cleans it up afterward. The SQL tests observe actual PostgreSQL lock waits and check committed rows, uniqueness, foreign keys, and rollback.

## API

| Method and path                                      | Required input                                                 | Success                              |
| ---------------------------------------------------- | -------------------------------------------------------------- | ------------------------------------ |
| `POST /api/v1/messages`                              | `x-tenant-id`, JSON `tenantId`, `conversationId`, `to`, `text` | `201`, message and `Location` header |
| `GET /api/v1/messages/:messageId`                    | `x-tenant-id`                                                  | `200`, message                       |
| `GET /api/v1/conversations/:conversationId/messages` | `x-tenant-id`, optional `limit` and `cursor` query parameters  | `200`, page                          |
| `POST /api/v1/webhooks/provider`                     | JSON `eventId`, `messageId`, `status`, `occurredAt`            | `200`, event acknowledgment          |
| `GET /health`                                        | None                                                           | `200`, service and database status   |

Successful responses use `{"success":true,"data":...}`. Errors use the following shape. `details` is an empty array for errors without field issues.

```json
{
  "success": false,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Invalid request parameters",
    "details": [{ "field": "body.text", "code": "invalid_type" }]
  }
}
```

| Status | Error codes                                                               |
| ------ | ------------------------------------------------------------------------- |
| `400`  | `VALIDATION_ERROR`, `MALFORMED_JSON`, `INVALID_CURSOR`, `BAD_REQUEST`     |
| `401`  | `INVALID_TENANT`                                                          |
| `403`  | `TENANT_MISMATCH`                                                         |
| `404`  | `MESSAGE_NOT_FOUND`, `ROUTE_NOT_FOUND`                                    |
| `409`  | `EVENT_ID_CONFLICT`                                                       |
| `413`  | `PAYLOAD_TOO_LARGE`                                                       |
| `415`  | `UNSUPPORTED_MEDIA_TYPE` for unsupported JSON charset or content encoding |
| `500`  | `INTERNAL_ERROR`                                                          |
| `503`  | `DATABASE_UNAVAILABLE`                                                    |

The message object includes `messageId`, `tenantId`, `conversationId`, `to`, `text`, `status`, `statusOccurredAt`, `createdAt`, and `updatedAt`. For `QUEUED` messages, `statusOccurredAt` is null. History returns `{ "messages": [], "hasMore": false, "nextCursor": null }` for an empty conversation. Webhooks return `eventId`, `messageId`, `outcome`, and `duplicate`. Health returns `{"success":true,"data":{"status":"ok","database":"up"}}`. Application responses include an `x-request-id` header and `Cache-Control: no-store`. Health returns `503` if PostgreSQL or either required table is unavailable. See the full validation rules, outcomes, examples, and curl workflow in [API.md](docs/API.md).

### Postman

Import the collection and environment, select **Local messaging**, and run the collection against the running API. The collection skips the next-page request when there is no cursor. To exercise pagination, create at least two messages in the same conversation and set the environment’s `limit` to `1`. [Postman collection](postman/messaging.postman_collection.json) · [Local environment](postman/local.postman_environment.json)

## Persistence and behavior

- `messages` stores the tenant, conversation, recipient, content, current status and timestamps. It has a primary key on `id`, a tenant-and-ID index, and a keyset index on `(tenant_id, conversation_id, created_at, id)`.
- `webhook_events` stores unique `event_id` values, a deferred foreign key to the message, the provider timestamp, receive and processing timestamps, and the processing outcome. Timestamps use `TIMESTAMPTZ`.
- A transaction registers each event, locks the target message, records the outcome, and commits before acknowledgment. Identical retries return the original outcome. Conflicting event IDs return `409`. Unknown messages return `404` and their events roll back.
- Allowed transitions are `QUEUED → SENT, DELIVERED, READ, FAILED`, `SENT → DELIVERED, READ, FAILED`, and `DELIVERED → READ`. `READ` and `FAILED` are terminal. Older events, equal timestamp changes, repeated statuses, and disallowed transitions are recorded and acknowledged without changing the message.
- History uses ascending creation time and message ID. A signed cursor preserves the exact database key and scopes it to the tenant and conversation. New rows after the cursor can appear on later pages. Start a fresh traversal to include rows committed behind an earlier boundary.

## Architecture and operating assumptions

Express routes pair validation middleware with small HTTP handlers in `src/routes/api.js`. Services own business rules, and repositories execute parameterized SQL. Pino emits correlation IDs, route, status, duration, and relevant resource identifiers without logging bodies, credentials, or recipient fields. Helmet adds HTTP security headers and JSON requests use UTF-8 and have a 32 KiB body limit. The API drains requests and closes the database pool on shutdown. After 10 seconds it exits with an error so a stalled connection cannot hold the process indefinitely.

The `x-tenant-id` header simulates authentication for the interview. Expose this setup only within a trusted development environment. Production would derive tenant membership from a verified JWT or gateway identity and verify provider signatures over raw webhook bodies. The synchronous design trades broker operations for database transaction latency. Concurrent events for a busy message serialize on one row. Higher-volume deployments could introduce a durable inbox and workers. The supporting documents cover design and trade-offs, requirement traceability, and verification results. [Design](docs/DESIGN.md) · [Requirements](REQUIREMENTS.md) · [Verification](VERIFICATION.md) · [Code review](CODE_REVIEW.md) · [Final evaluation](FINAL_REPORT.md)
