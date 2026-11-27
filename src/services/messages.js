import { randomUUID } from 'node:crypto';
import { HttpError, messageNotFound } from '../errors/http-error.js';
import {
  findMessageForTenant,
  insertMessage,
  listMessages,
} from '../repositories/messages.js';
import { decodeCursor, encodeCursor } from '../utils/cursor.js';

export function createMessage(db, tenantId, input) {
  if (input.tenantId !== tenantId)
    throw new HttpError(
      403,
      'TENANT_MISMATCH',
      'Body tenant does not match x-tenant-id',
    );
  return insertMessage(db, {
    ...input,
    tenantId,
    messageId: `msg-${randomUUID()}`,
  });
}

export async function getMessage(db, tenantId, messageId) {
  const message = await findMessageForTenant(db, tenantId, messageId);
  if (!message) throw messageNotFound();
  return message;
}

export async function getHistory(
  db,
  cursorSecret,
  tenantId,
  conversationId,
  { limit = 20, cursor },
) {
  const after = cursor
    ? decodeCursor(cursorSecret, tenantId, conversationId, cursor)
    : null;
  const rows = await listMessages(
    db,
    tenantId,
    conversationId,
    limit + 1,
    after,
  );
  const hasMore = rows.length > limit;
  const page = rows.slice(0, limit);
  return {
    messages: page.map(
      ({ cursorTimestamp: _cursorTimestamp, ...message }) => message,
    ),
    hasMore,
    nextCursor: hasMore
      ? encodeCursor(cursorSecret, tenantId, conversationId, page.at(-1))
      : null,
  };
}
