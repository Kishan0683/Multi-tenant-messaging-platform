# Design notes

```mermaid
flowchart LR
    Client[Simulated tenant client] --> API[Express API]
    Provider[Simulated webhook provider] --> API
    API --> Routes[Route middleware and HTTP handlers]
    Routes --> Service[Message and webhook services]
    Service --> Repo[Parameterized SQL repositories]
    Repo --> DB[(PostgreSQL)]
    API --> Logs[Pino request logs]
```

## Transactions and idempotency

```mermaid
sequenceDiagram
    participant P as Provider
    participant A as API
    participant D as PostgreSQL
    P->>A: POST provider event
    A->>D: BEGIN and INSERT ON CONFLICT DO NOTHING
    alt Existing event ID
        A->>D: Read committed event and compare payload
        alt Identical payload
            A->>D: COMMIT
            A-->>P: 200 with original outcome
        else Conflicting payload
            A->>D: ROLLBACK
            A-->>P: 409
        end
    else New event ID
        A->>D: Lock message FOR NO KEY UPDATE
        alt Unknown message
            A->>D: ROLLBACK
            A-->>P: 404
        else Known message
            A->>A: Evaluate transition against locked row
            opt Allowed transition
                A->>D: Update effective status and timestamp
            end
            A->>D: Store final outcome and COMMIT
            A-->>P: 200 with committed outcome
        end
    end
```

The event primary key arbitrates concurrent duplicate deliveries. Under the transaction's Read Committed isolation, a conflicting insert waits for the other transaction to finish, and the following select sees its committed result. A deferred foreign key permits event registration before lookup. The new event's provisional outcome is transaction-local. Every successful new event finalizes its outcome before commit. A rejected update, finalization, or commit leaves the transaction unapplied. Write transactions request synchronous commit so a successful acknowledgment requires the configured PostgreSQL durability guarantees, including local WAL flush when fsync is enabled. If the commit response is lost, the API returns a failure while the commit result remains unknown. A retry with the same event ID resolves against the stored outcome or processes the event if the transaction did not commit. [PostgreSQL INSERT reference](https://www.postgresql.org/docs/16/sql-insert.html) · [node-postgres transaction guide](https://node-postgres.com/features/transactions)

Distinct events for a message serialize using `FOR NO KEY UPDATE`. Provider timestamps are compared with the last effective provider timestamp, which starts as null. The first admissible event at a timestamp wins under the row lock. Identical-status events preserve the effective timestamp. These rules mean delivery order can affect the result for equal timestamps or competing terminal states. In particular, a later successful provider event cannot recover a message that entered terminal `FAILED`. A production recovery policy would need explicit provider semantics.

## Pagination and tenant isolation

All tenant-facing reads filter by tenant in PostgreSQL. Creation confirms that the validated body agrees with the tenant header and writes that authenticated identity. Conversation IDs can be shared across tenants. Cache-Control instructs clients and intermediaries to avoid storing API responses. The webhook is a separate simulated provider boundary and uses globally unique message IDs.

The first page sorts by `(created_at, id)`. Subsequent pages query keys strictly greater than the supplied boundary and fetch one extra row to detect continuation. The signed cursor binds the tenant and conversation and preserves microseconds independently of JavaScript's millisecond timestamp representation. Clients treat it as opaque. The signature provides integrity and scope binding, and the encoded contents remain readable. The cursor has no expiry and becomes invalid if its signing key changes. Requests see separate database snapshots. New rows after the boundary can appear as pagination proceeds. Start a fresh traversal to include rows committed behind the boundary.

## Threat model and scaling

In production, verify JWT issuer, audience, signature, expiry and tenant authorization, and use the verified identity instead of accepting the caller's tenant header. Verify provider signatures using the unmodified request bytes, enforce the provider replay window, and bind the provider identity to the messages that provider controls. Use TLS, secret rotation, rate limits and appropriate database roles. Keep log access restricted since event IDs and message IDs can still be correlation identifiers.

PostgreSQL enforces a statement deadline. The client also sets a read deadline for a stalled transport. On a read timeout or connection failure, the transaction discards that connection. Shutdown allows in-flight work to finish for up to ten seconds. Synchronous transactions keep acknowledgment semantics straightforward. Lock contention on a hot message and database availability affect webhook latency. A higher-throughput design can persist a verified event to a durable inbox before acknowledging, relay through a transactional outbox to a broker, partition work by message ID, and have workers reuse the deduplication and transition checks. Workers would retry transient failures with jittered exponential backoff and move exhausted or nonrecoverable failures to a dead-letter store with replay controls. Keep read traffic tenant-local when sharding and plan for global provider-event uniqueness using provider-aware routing or a central inbox. Distributed storage requires a defined consistency strategy for the event and message mutation. The submitted service uses synchronous processing and provides structured logs for external aggregation. A broker, workers, a dead-letter store and a metrics endpoint are future extensions.
