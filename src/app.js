import express from 'express';
import helmet from 'helmet';
import { HttpError, databaseUnavailable } from './errors/http-error.js';
import { errorResponse } from './middlewares/errors.js';
import { requestLogging } from './middlewares/http-logging.js';
import { registerApiRoutes } from './routes/api.js';

export function createApp({ pool, logger, cursorSecret }) {
  const app = express();
  app.disable('x-powered-by');
  app.use(requestLogging(logger));
  app.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  app.use(helmet());
  app.get('/health', async (_req, res) => {
    try {
      await pool.query({
        text: 'SELECT messages.id, webhook_events.event_id FROM messages CROSS JOIN webhook_events WHERE false',
        query_timeout: 3000,
      });
    } catch (error) {
      res.locals.logger.warn(
        { databaseCode: error.code },
        'Database health check failed',
      );
      throw databaseUnavailable();
    }
    res.json({ success: true, data: { status: 'ok', database: 'up' } });
  });
  registerApiRoutes(app, { pool, logger, cursorSecret });
  app.use((_req, _res, next) =>
    next(new HttpError(404, 'ROUTE_NOT_FOUND', 'Route not found')),
  );
  app.use(errorResponse);
  return app;
}
