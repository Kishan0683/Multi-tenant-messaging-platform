# API reference

## Create and read messages

Send the tenant identity as `x-tenant-id` on all three message endpoints. Tenant IDs are 1–64 characters. Conversation, message, and event IDs are 1–128 characters. Each starts with an ASCII letter or digit and can include letters, digits, underscores, and hyphens thereafter.

The create body accepts exactly `tenantId`, `conversationId`, `to`, and `text`. Recipients use a plus sign followed by 2–15 digits, with a nonzero first digit. Text must contain a non-whitespace character and fit in 4096 UTF-16 code units. Null characters and malformed Unicode are rejected. POST endpoints accept UTF-8 JSON bodies up to 32 KiB. Malformed UTF-8 returns `400` and unsupported charsets return `415`. Missing or malformed tenant headers return `401`. A valid create tenant that differs from the header returns `403`.

```json
{
  "tenantId": "tenant-a",
  "conversationId": "conv-100",
  "to": "+919876543210",
  "text": "Your Order has shipped"
}
```

The POST response is `201` with a `Location` header. A GET on that location returns `200` with the same shape and the latest status. A missing or cross-tenant resource returns the same `404` response. Application responses send `Cache-Control: no-store`.

```json
{
  "success": true,
  "data": {
    "messageId": "msg-f676baeb-38bc-47ef-b760-919602d6de88",
    "tenantId": "tenant-a",
    "conversationId": "conv-100",
    "to": "+919876543210",
    "text": "Your Order has shipped",
    "status": "QUEUED",
    "statusOccurredAt": null,
    "createdAt": "2026-10-16T08:25:00.000Z",
    "updatedAt": "2026-10-16T08:25:00.000Z"
  }
}
```

History accepts an integer `limit` of 1–100, with a default of 20. The response data contains `messages` (an array of the same message shape), `hasMore`, and `nextCursor`. Pass the cursor unchanged via the `cursor` query parameter. An empty conversation returns an empty array and a null cursor. The last page also has a null cursor. Altered cursors or cursors from another scope return `400`.

## Provider events

```json
{
  "eventId": "evt-001",
  "messageId": "msg-f676baeb-38bc-47ef-b760-919602d6de88",
  "status": "DELIVERED",
  "occurredAt": "2026-10-16T08:30:00.000Z"
}
```

Send an ISO 8601 timestamp with seconds, a timezone (`Z` or numeric offset), and up to three fractional digits. Offsets are normalized to UTC. The valid statuses are `SENT`, `DELIVERED`, `READ`, and `FAILED`.

```json
{
  "success": true,
  "data": {
    "eventId": "evt-001",
    "messageId": "msg-f676baeb-38bc-47ef-b760-919602d6de88",
    "outcome": "APPLIED",
    "duplicate": false
  }
}
```

| Outcome                   | Meaning                                                             |
| ------------------------- | ------------------------------------------------------------------- |
| `APPLIED`                 | Transition changed the current status and its effective timestamp   |
| `IGNORED_SAME_STATUS`     | Incoming status is already current, regardless of timestamp         |
| `IGNORED_OLDER`           | A different status arrived with an earlier provider timestamp       |
| `IGNORED_EQUAL_TIMESTAMP` | A different status arrived at the same effective provider timestamp |
| `IGNORED_TRANSITION`      | A newer event attempted a disallowed transition                     |

Sending the same event ID, message ID, status and instant again sets `duplicate` to true and returns the original outcome. Reusing the ID for a different payload returns `409`. A new event for an unknown message returns `404` and is rolled back.

## Local curl workflow

These commands assume the default example port. Use a fresh event ID when sending a new event.

```sh
base=http://localhost:3000
curl -fsS "$base/health"

created=$(curl -fsS "$base/api/v1/messages" \
  -H 'x-tenant-id: tenant-a' -H 'Content-Type: application/json' \
  -d '{"tenantId":"tenant-a","conversationId":"conv-100","to":"+919876543210","text":"Your Order has shipped"}')
message_id=$(printf '%s' "$created" | node -p "JSON.parse(require('node:fs').readFileSync(0, 'utf8')).data.messageId")

curl -fsS "$base/api/v1/messages/$message_id" -H 'x-tenant-id: tenant-a'
curl -fsS "$base/api/v1/conversations/conv-100/messages?limit=20" -H 'x-tenant-id: tenant-a'

curl -fsS "$base/api/v1/webhooks/provider" -H 'Content-Type: application/json' \
  -d "{\"eventId\":\"evt-$message_id\",\"messageId\":\"$message_id\",\"status\":\"DELIVERED\",\"occurredAt\":\"2026-10-16T08:30:00.000Z\"}"
```
