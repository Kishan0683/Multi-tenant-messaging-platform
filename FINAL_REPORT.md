# Final submission report

**Internal assessment on 26 November 2026.** This is an engineering assessment against the supplied interview rubric. It is independent of any employer score.

## Fresh setup and correction

I extracted the submitted ZIP to a temporary directory, confirmed that `node_modules` and `.env` were absent, and ran `npm ci` with an empty npm cache. The tools were Node.js 22.23.5, npm 10.9.9, PostgreSQL 16.14, and Docker Compose 5.0.1. The application and test runner read their settings from the documented `.env`. No existing application database or dependency installation was used.

I initialized a new local PostgreSQL cluster with SCRAM-authenticated TCP connections. Host port 5432 was already occupied, so the evaluator cluster used loopback port 55471. I supplied the corresponding socket, port, and administrator options to the README database commands and changed the two local connection URLs. The README now identifies these options and explains which URLs to update. The application still ran on its documented port 3000.

I reproduced one submission workflow failure. The original Postman collection's default run requested the next page when the history response contained a null cursor. On a fresh conversation, Newman returned exit code 1 with HTTP statuses `200, 201, 200, 200, 400, 200`. The corrected collection advances directly to the webhook when the first page has no cursor, and still requests the continuation when a cursor is available. The API, database migration, dependency manifests, and automated tests stayed the same. [Postman collection workflow](https://learning.postman.com/docs/tests-and-scripts/running-collections/building-workflows/)

## Executed commands and observations

The blocks show the primary commands executed. `$LAB` denotes the disposable evaluation directory. Evaluator scripts, generated credentials, raw logs, and dependency caches were kept outside the submitted source.

### Native setup and checks

```sh
unzip -q messaging-assignment.zip -d "$LAB/native"
npm ci
cp .env.example .env
createuser -h "$LAB/socket" -p 55471 -U messaging_evaluator --pwprompt messaging
createdb -h "$LAB/socket" -p 55471 -U messaging_evaluator --owner=messaging messaging
createdb -h "$LAB/socket" -p 55471 -U messaging_evaluator --owner=messaging messaging_test
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
npm run migrate
npm run migrate
npm test
npm run test:unit
npm run lint
npm run format:check
npm audit --json
npm start
```

The empty-cache install added 234 packages. The database catalog showed `messaging` as a role without superuser or createdb privileges and confirmed the primary keys, status checks, deferred foreign key, migration ledger, and indexes. The first migration applied `001_messages.sql`. The second found no pending migration. Both full test runs passed **70 tests** in three files, including 43 integration cases and 27 unit cases. The unit-only run, lint and formatting passed. The npm advisory query reported zero known vulnerabilities at evaluation time.

I executed the curl block from the API reference unchanged against `npm start`. Additional loopback HTTP checks sent twelve simultaneous copies of one event, then two distinct statuses. Exactly one duplicate request applied the event, and the later `READ` state survived concurrent writes and an older event. SQL confirmed four committed evaluation event records, including the ignored stale event. Reusing the event ID with different data returned `409`. Invalid and unknown-message events added no records.

Three cursor pages matched PostgreSQL's `(created_at, id)` order. I verified cross-tenant message, history, and cursor boundaries, invalid request responses, and `Cache-Control: no-store`. A second independent `npm start` process retrieved the same message status and timestamp after the first exited gracefully. Request logs contained outcome and duplicate fields, and omitted the submitted message text, recipient, and authorization marker.

### Postman and Compose

```sh
curl -fsSL https://schema.getpostman.com/json/collection/v2.1.0/collection.json
npm exec --yes --package=newman@6.2.1 -- newman run \
  postman/messaging.postman_collection.json -e postman/local.postman_environment.json
docker compose config --quiet
docker compose build --no-cache
docker compose up --build -d --wait
docker compose ps -a
docker compose logs migrate
curl -fsS http://localhost:3000/health
docker compose run --rm migrate
docker compose down
docker compose up -d --wait
docker compose down
```

The Newman invocations used a JSON reporter in addition to checking process exit status. I validated the collection against the official v2.1 Draft 4 schema. The corrected fresh-conversation run exited 0 with five responses `200, 201, 200, 200, 200`. With an existing second page and `limit=1`, all six requests succeeded, including the continuation. Newman was installed in a separate evaluator cache. [Newman command-line runner](https://learning.postman.com/docs/reference/newman-cli/command-line-integration-with-newman/)

The no-cache Docker build ran a fresh production dependency install. The second extraction started with a new Compose project and no database volume. PostgreSQL and the application became healthy, the initial migration exited 0, and a repeat applied nothing. The unchanged Postman environment passed on this fresh stack. A message written through the API survived a complete `docker compose down` and `docker compose up -d --wait`. The running application image had no `.env` file.

## Rubric

| Category                             |      Score | Evidence and deductions                                                                                                                                                                                                                                                                                                                                 |
| ------------------------------------ | ---------: | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Functional requirements              |      20/20 | The README workflow started the service and exercised all five routes. Live HTTP checks and integration tests covered payload validation, lookup, cursor pagination, missing resources, and persistence.                                                                                                                                                |
| Idempotency and concurrency          |      19/20 | Twelve simultaneous deliveries produced one application and one event row. PostgreSQL tests observed actual row and unique-index waits, conflicts, rollback, and retry. A process crash in the commit-acknowledgment window was outside the exercised cases.                                                                                            |
| Database design                      |       9/10 | Fresh schema creation and repeat migrations worked. PostgreSQL catalog and integration checks confirmed keys, indexes, checks, deferred referential integrity, and durable commit configuration. Migrations track filenames without checksums, so the runner cannot detect edits to an applied migration.                                               |
| Status-transition handling           |       9/10 | Live tests verified advancement to `READ` and stale-event rejection. Integration tests also covered skipped states, terminal states, repeated statuses, equal timestamps, and effective timestamp preservation. The chosen equal-time ordering and terminal `FAILED` policy leave no automatic reconciliation when conflicting provider updates arrive. |
| Security and tenant isolation        |       8/10 | Live checks confirmed tenant-scoped reads, mismatched create rejection, cursor scope, no-store responses, and safe logs. SQL inputs are bound parameters. The permitted simulated tenant header and trusted local webhook leave production identity and signature verification outside the scope.                                                       |
| Code quality and maintainability     |       9/10 | Route handlers, services, SQL, and the transition policy are easy to locate. Shared validation and structured errors keep behavior consistent. Services depend on HTTP error types, which couples part of the business layer to the transport.                                                                                                          |
| Automated testing                    |       9/10 | 70 tests passed, including real PostgreSQL constraint, contention, rollback, and outage tests. Actual server-process restart and the Postman workflow were exercised separately from the repository's automated test suite.                                                                                                                             |
| Documentation and reproducible setup |       9/10 | A clean install, database setup, and both native and Compose startup were reproduced. The README now covers non-default ports and the Postman empty-cursor workflow. Native setup still requires platform-specific PostgreSQL provisioning and administrator access.                                                                                    |
| **Total**                            | **92/100** | All mandatory PDF acceptance criteria were verified.                                                                                                                                                                                                                                                                                                    |

## Final submission checklist

| Requirement                                          | Status       | Evidence                                                                                                |
| ---------------------------------------------------- | ------------ | ------------------------------------------------------------------------------------------------------- |
| Fresh dependency installation                        | PASS         | Empty npm cache and extraction with no `node_modules`                                                   |
| Environment configuration                            | PASS         | Copied `.env.example` and used generated credentials                                                    |
| Database setup                                       | PASS         | New cluster, application role, and separate test database                                               |
| Reproducible migrations                              | PASS         | Initial apply and empty repeat in both setups                                                           |
| Application startup                                  | PASS         | Independent native `npm start` processes and Compose health                                             |
| `POST /api/v1/messages`                              | PASS         | `201`, `QUEUED`, validation, and tenant match                                                           |
| `GET /api/v1/messages/:messageId`                    | PASS         | Persisted fields, status timestamps, and cross-tenant `404`                                             |
| `GET /api/v1/conversations/:conversationId/messages` | PASS         | Three live cursor pages and database-backed timestamp-tie tests                                         |
| `POST /api/v1/webhooks/provider`                     | PASS         | Applied, ignored, duplicate, `400`, `404`, and `409` flows                                              |
| `GET /health`                                        | PASS         | Live `200` and integration `503` checks                                                                 |
| Real persistence                                     | PASS         | Same record after native restart and full Compose teardown and restart                                  |
| Duplicate and conflicting webhook IDs                | PASS         | Correct acknowledgment, unchanged original event, and SQL row count                                     |
| Concurrent webhooks and transaction rollback         | PASS         | Live parallel traffic, measured PostgreSQL waits, and injected database failure                         |
| Out-of-order events and status transitions           | PASS         | Live stale event after `READ` and boundary cases in the suite                                           |
| Tenant isolation                                     | PASS         | Cross-tenant message, history, and signed cursor requests                                               |
| Cursor pagination                                    | PASS         | Chronological ordering, tie-breaker, final-page metadata, and cursor scope                              |
| Validation and safe error responses                  | PASS         | Tested invalid bodies, malformed UTF-8 and JSON, bounds, and unknown resources                          |
| Automated tests, linting, and formatting             | PASS         | Full suite, unit-only command, and both checks                                                          |
| Docker configuration and runtime                     | PASS         | Clean build, fresh volume, healthy services, and persisted record                                       |
| Postman collection and local environment             | PASS         | Official schema and live Newman runs on empty and paginated conversations                               |
| Postman desktop UI import                            | NOT VERIFIED | Newman exercised the submitted v2.1 files                                                               |
| Documentation and design notes                       | PASS         | README commands, curl examples, schema, trust assumptions, and trade-offs reviewed                      |
| Secrets and forbidden ZIP contents                   | PASS         | Allowlisted archive, sample-value checks, and scan for evaluator secrets and common credential patterns |
| Clean source submission                              | PASS         | ZIP integrity and file-by-file content verification                                                     |
| Container OS vulnerability scan                      | NOT VERIFIED | The npm advisory scan covered the dependency tree                                                       |
| Production load and commit-window crash tests        | NOT VERIFIED | The concurrency and rollback checks used real PostgreSQL in a local environment                         |

## Readiness and remaining limitations

**Ready for interview submission.** The Postman workflow failure was fixed and rerun. No mandatory checklist entry remains unverified. The assignment uses simulated provider trust and tenant identity. History reads live snapshots, and status processing follows the documented first-effective timestamp and terminal-state rules. Sustained throughput, a crash at the instant of commit, desktop Postman import, and container OS advisory coverage were outside the verification performed. The credential scan covers the submitted files and known evaluator values. It is limited to common credential patterns and does not certify repository history.

See the [requirement traceability matrix](REQUIREMENTS.md), [run instructions](README.md), and [design notes](docs/DESIGN.md).
