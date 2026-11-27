export async function registerEvent(db, event) {
  // The caller finalizes the outcome before commit. Pending rows are never visible outside the transaction.
  const result = await db.query(
    `INSERT INTO webhook_events
      (event_id, message_id, status, occurred_at, processing_outcome)
    VALUES ($1, $2, $3, $4, 'APPLIED') ON CONFLICT (event_id) DO NOTHING`,
    [event.eventId, event.messageId, event.status, event.occurredAt],
  );
  return result.rowCount === 1;
}

export async function compareExistingEvent(db, event) {
  const { rows } = await db.query(
    `SELECT processing_outcome AS outcome,
      (message_id = $2 AND status = $3 AND occurred_at = $4) AS identical
    FROM webhook_events WHERE event_id = $1`,
    [event.eventId, event.messageId, event.status, event.occurredAt],
  );
  return rows[0];
}

export async function finishEvent(db, eventId, outcome) {
  await db.query(
    `UPDATE webhook_events SET processing_outcome = $2, processed_at = clock_timestamp()
    WHERE event_id = $1`,
    [eventId, outcome],
  );
}
