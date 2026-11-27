import { once } from 'node:events';
import { createApp } from './app.js';
import { databasePool } from './config/database.js';
import { readConfig } from './config/env.js';
import { createLogger } from './config/logger.js';

let logger = createLogger();
let pool;
try {
  const config = readConfig();
  logger = createLogger(config.LOG_LEVEL);
  pool = databasePool(config.DATABASE_URL, logger);
  const app = createApp({ pool, logger, cursorSecret: config.CURSOR_SECRET });
  const server = app.listen(config.PORT, config.BIND_HOST);
  await once(server, 'listening');
  logger.info(
    { host: config.BIND_HOST, port: config.PORT },
    'HTTP server listening',
  );

  let shuttingDown = false;
  function shutdown(signal) {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, 'HTTP server shutting down');
    const deadline = setTimeout(() => {
      logger.error('HTTP server shutdown deadline exceeded');
      process.exit(1);
    }, 10_000);
    deadline.unref();
    server.close(async (error) => {
      try {
        await pool.end();
        if (error) throw error;
        logger.info('Shutdown complete');
      } catch (shutdownError) {
        logger.error({ code: shutdownError.code }, 'Shutdown failed');
        process.exitCode = 1;
      } finally {
        clearTimeout(deadline);
      }
    });
  }
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
} catch (error) {
  const fields = error.issues?.map(({ path }) => path.join('.'));
  logger.error({ code: error.code, fields }, 'Server startup failed');
  await pool?.end();
  process.exitCode = 1;
}
