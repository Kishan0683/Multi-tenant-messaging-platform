CREATE TABLE messages (
  id varchar(128) PRIMARY KEY,
  tenant_id varchar(64) NOT NULL CHECK (tenant_id ~ '^[A-Za-z0-9][A-Za-z0-9_-]*$'),
  conversation_id varchar(128) NOT NULL CHECK (conversation_id ~ '^[A-Za-z0-9][A-Za-z0-9_-]*$'),
  recipient varchar(16) NOT NULL CHECK (recipient ~ '^\+[1-9][0-9]{1,14}$'),
  text varchar(4096) NOT NULL CHECK (text ~ '[^[:space:]]'),
  status text NOT NULL DEFAULT 'QUEUED' CHECK (status IN ('QUEUED', 'SENT', 'DELIVERED', 'READ', 'FAILED')),
  status_occurred_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK ((status = 'QUEUED') = (status_occurred_at IS NULL))
);

CREATE INDEX messages_tenant_id_idx ON messages (tenant_id, id);
CREATE INDEX messages_conversation_history_idx ON messages (tenant_id, conversation_id, created_at, id);

CREATE TABLE webhook_events (
  event_id varchar(128) PRIMARY KEY,
  message_id varchar(128) NOT NULL REFERENCES messages(id) DEFERRABLE INITIALLY DEFERRED,
  status text NOT NULL CHECK (status IN ('SENT', 'DELIVERED', 'READ', 'FAILED')),
  occurred_at timestamptz NOT NULL,
  received_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  processed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  processing_outcome text NOT NULL CHECK (processing_outcome IN (
    'APPLIED', 'IGNORED_OLDER', 'IGNORED_SAME_STATUS', 'IGNORED_EQUAL_TIMESTAMP', 'IGNORED_TRANSITION'
  ))
);

CREATE INDEX webhook_events_message_id_idx ON webhook_events (message_id);
