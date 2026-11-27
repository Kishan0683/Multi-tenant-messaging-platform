import { json } from 'express';
import { HttpError } from '../errors/http-error.js';
import { requireTenant, validate } from '../middlewares/validate.js';
import { createMessage, getHistory, getMessage } from '../services/messages.js';
import { processWebhook } from '../services/webhooks.js';
import {
  conversationParams,
  createMessageBody,
  historyQuery,
  messageParams,
  webhookBody,
} from '../validators/requests.js';

const utf8 = new TextDecoder('utf-8', { fatal: true });

function verifyJson(_req, _res, body, encoding) {
  if (encoding !== 'utf-8')
    throw new HttpError(415, 'UNSUPPORTED_MEDIA_TYPE', 'JSON must use UTF-8');
  try {
    utf8.decode(body);
  } catch (error) {
    if (error.code !== 'ERR_ENCODING_INVALID_ENCODED_DATA') throw error;
    throw new HttpError(400, 'MALFORMED_JSON', 'Malformed JSON body');
  }
}

const readJson = json({ limit: '32kb', inflate: false, verify: verifyJson });

export function registerApiRoutes(app, { pool, logger, cursorSecret }) {
  app.post(
    '/api/v1/messages',
    requireTenant,
    readJson,
    validate({ body: createMessageBody }),
    async (_req, res) => {
      const { tenantId, input } = res.locals;
      const message = await createMessage(pool, tenantId, input.body);
      res.locals.logFields = { messageId: message.messageId };
      res.location(`/api/v1/messages/${message.messageId}`);
      res.status(201).json({ success: true, data: message });
    },
  );
  app.get(
    '/api/v1/messages/:messageId',
    requireTenant,
    validate({ params: messageParams }),
    async (_req, res) => {
      const { tenantId, input } = res.locals;
      const { messageId } = input.params;
      res.locals.logFields = { messageId };
      const message = await getMessage(pool, tenantId, messageId);
      res.json({ success: true, data: message });
    },
  );
  app.get(
    '/api/v1/conversations/:conversationId/messages',
    requireTenant,
    validate({ params: conversationParams, query: historyQuery }),
    async (_req, res) => {
      const { tenantId, input } = res.locals;
      const page = await getHistory(
        pool,
        cursorSecret,
        tenantId,
        input.params.conversationId,
        input.query,
      );
      res.json({ success: true, data: page });
    },
  );
  app.post(
    '/api/v1/webhooks/provider',
    readJson,
    validate({ body: webhookBody }),
    async (_req, res) => {
      const { body } = res.locals.input;
      const { messageId, eventId } = body;
      const logFields = { messageId, eventId };
      res.locals.logFields = logFields;
      const { outcome, duplicate } = await processWebhook(pool, logger, body);
      Object.assign(logFields, { outcome, duplicate });
      res.json({
        success: true,
        data: { eventId, messageId, outcome, duplicate },
      });
    },
  );
}
