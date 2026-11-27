import { createHmac, timingSafeEqual } from 'node:crypto';
import { HttpError } from '../errors/http-error.js';
import { resourceIdSchema } from '../validators/requests.js';

const tokenPattern = /^([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]{43})$/;
const timestampPattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;

function signature(key, payload) {
  return createHmac('sha256', key).update(payload).digest('base64url');
}

export function encodeCursor(key, tenantId, conversationId, row) {
  const payload = Buffer.from(
    JSON.stringify([
      1,
      tenantId,
      conversationId,
      row.cursorTimestamp,
      row.messageId,
    ]),
  ).toString('base64url');
  return `${payload}.${signature(key, payload)}`;
}

function invalidCursor() {
  return new HttpError(
    400,
    'INVALID_CURSOR',
    'Invalid cursor for this conversation',
  );
}

export function decodeCursor(key, tenantId, conversationId, token) {
  const match = tokenPattern.exec(token);
  if (!match) throw invalidCursor();
  const [, payload, mac] = match;
  if (!timingSafeEqual(Buffer.from(mac), Buffer.from(signature(key, payload))))
    throw invalidCursor();

  let value;
  try {
    value = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch {
    throw invalidCursor();
  }

  if (!Array.isArray(value) || value.length !== 5) throw invalidCursor();
  const [version, tenant, conversation, timestamp, messageId] = value;
  if (
    version !== 1 ||
    tenant !== tenantId ||
    conversation !== conversationId ||
    typeof timestamp !== 'string' ||
    !timestampPattern.test(timestamp) ||
    !resourceIdSchema.safeParse(messageId).success
  )
    throw invalidCursor();
  return { timestamp, messageId };
}
