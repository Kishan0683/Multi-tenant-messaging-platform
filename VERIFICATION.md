# Verification report

Verified on 26 November 2026 with Node.js 22.23.5, npm 10.9.9, local PostgreSQL 16.14, and Docker Compose 5.0.1. Local verification used a disposable PostgreSQL cluster. Compose used a dedicated project with temporary credentials. The source ZIP includes the code, migrations, tests, documentation, lockfile, environment example, and Postman files.

The table below records the original submission run. Later remediation is documented in the [code review](CODE_REVIEW.md). The latest refactor results follow the setup commands in this file.

## Results

| Check                                 | Commands or method executed                                                                                                                                                          | Result                                                                                                                                         |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Clean dependency install              | `npm exec --package=npm@10.9.9 -- npm ci` with the project cache and Node 22 on the path                                                                                             | Passed                                                                                                                                         |
| Migrations                            | `npm run migrate` on a fresh local database and again on the same database                                                                                                           | First run applied `001_messages.sql`. Subsequent runs reported no pending migrations                                                           |
| Automated suite                       | `npm test` with a dedicated `TEST_DATABASE_URL`                                                                                                                                      | 53 passed in two files, including 19 unit cases and 34 PostgreSQL integration cases                                                            |
| Unit-only script                      | `npm run test:unit`                                                                                                                                                                  | 19 passed                                                                                                                                      |
| Code and format checks                | `npm run lint`, `npm run format`, `npm run format:check`                                                                                                                             | Passed                                                                                                                                         |
| Local startup and documented examples | `npm start` and the curl workflow in the API reference, with an isolated test port                                                                                                   | Passed                                                                                                                                         |
| HTTP restart smoke                    | Two separate `node src/server.js` processes, live HTTP calls, and SIGTERM on each process                                                                                            | All five routes passed. Duplicate replay, tenant isolation, persisted status after restart, and safe log fields were checked                   |
| Compose configuration                 | `docker compose --env-file .env.example config --quiet`                                                                                                                              | Passed                                                                                                                                         |
| Compose runtime                       | `docker compose -p messaging-assignment-verify up --build -d --wait --wait-timeout 180`, `ps -a`, `logs migrate`, `run --rm migrate`, `restart app`, and `down` for the same project | Both health checks passed, the one-shot migration exited 0, rerunning it applied nothing, and the message remained available after app restart |
| Postman                               | Python Draft 4 validation against the official Postman v2.1 collection schema, plus referenced-variable and method/path assertions                                                   | Passed. Schema and endpoint coverage were checked programmatically                                                                             |
| Source packaging                      | `zip -r` over the source allowlist and `unzip -t`                                                                                                                                    | Archive integrity and contents checked                                                                                                         |

The integration suite checked the event primary key and foreign key directly, sent simultaneous identical and distinct events, injected a PostgreSQL failure after the message update to prove rollback, and verified continued use after that failure. Cursor traversal covered exact timestamp ties, adjacent microsecond timestamps, and tenant and conversation scope. The outage case used a real unavailable PostgreSQL endpoint.

A second-pass review checked transaction isolation, error mapping, request validation, dependency compatibility and startup order. A missing Unix socket initially produced `500` on message lookup. The connection error now maps to `503` and the regression case passes. The first container build exposed an npm 10 compatibility issue in the Vitest dependency tree. The lockfile was regenerated with npm 10 and uses the Vite 7 line supported by Vitest. The production image install and the full test install both passed with that lockfile.

## Implemented scope and limitations

The API implements tenant-scoped creation and reads, ascending keyset pagination, transactional webhook idempotency and status updates, database-backed health checks, and structured request logs. The requirement matrix maps each PDF criterion and each additional implementation requirement to its files and verification. [Requirement matrix](REQUIREMENTS.md)

The tenant header and provider trust are simulations. Status events use millisecond precision, the first admissible event at a timestamp wins, and `FAILED` is terminal. Pagination uses live data across requests. Broker-backed processing, replay tooling, and metrics are documented design extensions. No mandatory implementation failures remain. [Design notes](docs/DESIGN.md)

## Start and test

Install Node 22 and PostgreSQL 16. Follow the README to create the application and dedicated test databases and populate the example environment file. Then run the following commands from the project root. [Setup instructions](README.md)

```sh
npm ci
npm run migrate
npm start
```

Run tests from another terminal with the configured test database available.

```sh
npm test
npm run lint
npm run format:check
```

## Maintainability refactor verification

The refactor colocated endpoint wiring and thin HTTP handlers, reused resource ID validation, and clarified the repository method names. It preserved the API contracts, status policy, SQL, migration, and dependency lockfile.

On 26 November 2026, `npm test` passed 69 tests before the refactor and 70 afterward on Node.js 22.23.5 and isolated PostgreSQL 16.14. The additional case verifies that webhook timestamps with more than three fractional digits return `400` without a write. All prior cases ran, including the PostgreSQL contention and rollback tests. `npm run lint` and `npm run format:check` passed. A fresh `npm run migrate` applied the schema and a second run applied nothing.

Live HTTP checks passed for every endpoint, including tenant isolation, replay, safe logging, and persistence across two Node.js processes. A comparison of 610 ID and timestamp cases matched the previous validators.

Docker Compose configuration and the rebuilt stack passed. PostgreSQL and the API became healthy, migrations were repeatable, and the message remained available after the app container restarted.
