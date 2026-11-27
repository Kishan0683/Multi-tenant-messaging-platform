const fields = `id AS "messageId", tenant_id AS "tenantId", conversation_id AS "conversationId",
  recipient AS "to", text, status, status_occurred_at AS "statusOccurredAt",
  created_at AS "createdAt", updated_at AS "updatedAt"`;

export async function insertMessage(db, message) {
  const { rows } = await db.query(
    `INSERT INTO messages (id, tenant_id, conversation_id, recipient, text)
    VALUES ($1, $2, $3, $4, $5) RETURNING ${fields}`,
    [
      message.messageId,
      message.tenantId,
      message.conversationId,
      message.to,
      message.text,
    ],
  );
  return rows[0];
}

export async function findMessageForTenant(db, tenantId, messageId) {
  const { rows } = await db.query(
    `SELECT ${fields} FROM messages WHERE tenant_id = $1 AND id = $2`,
    [tenantId, messageId],
  );
  return rows[0];
}

export async function lockMessageStatus(db, messageId) {
  const { rows } = await db.query(
    'SELECT status, status_occurred_at FROM messages WHERE id = $1 FOR NO KEY UPDATE',
    [messageId],
  );
  return rows[0];
}

export async function updateStatus(db, event) {
  await db.query(
    `UPDATE messages SET status = $2, status_occurred_at = $3, updated_at = clock_timestamp()
    WHERE id = $1`,
    [event.messageId, event.status, event.occurredAt],
  );
}

export async function listMessages(db, tenantId, conversationId, limit, after) {
  const select = `SELECT ${fields}, to_char(created_at AT TIME ZONE 'UTC',
      'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "cursorTimestamp"
    FROM messages WHERE tenant_id = $1 AND conversation_id = $2`;
  const order = 'ORDER BY created_at, id';
  const { rows } = after
    ? await db.query(
        `${select} AND (created_at, id) > ($3::timestamptz, $4) ${order} LIMIT $5`,
        [tenantId, conversationId, after.timestamp, after.messageId, limit],
      )
    : await db.query(`${select} ${order} LIMIT $3`, [
        tenantId,
        conversationId,
        limit,
      ]);
  return rows;
}
