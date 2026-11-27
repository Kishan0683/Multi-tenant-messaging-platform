import { transaction } from '../config/database.js';
import { HttpError, messageNotFound } from '../errors/http-error.js';
import { lockMessageStatus, updateStatus } from '../repositories/messages.js';
import {
  compareExistingEvent,
  finishEvent,
  registerEvent,
} from '../repositories/webhook-events.js';
import { decideOutcome } from './status-policy.js';

export function processWebhook(pool, logger, event) {
  return transaction(pool, logger, async (db) => {
    if (!(await registerEvent(db, event))) {
      const existing = await compareExistingEvent(db, event);
      if (!existing.identical)
        throw new HttpError(
          409,
          'EVENT_ID_CONFLICT',
          'Event ID already has a different payload',
        );
      return { outcome: existing.outcome, duplicate: true };
    }

    const message = await lockMessageStatus(db, event.messageId);
    if (!message) throw messageNotFound();

    const outcome = decideOutcome(
      message.status,
      message.status_occurred_at,
      event.status,
      event.occurredAt,
    );
    if (outcome === 'APPLIED') await updateStatus(db, event);
    await finishEvent(db, event.eventId, outcome);
    return { outcome, duplicate: false };
  });
}
