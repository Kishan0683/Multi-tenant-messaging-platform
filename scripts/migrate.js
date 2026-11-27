import { databasePool } from '../src/config/database.js';
import { databaseUrl } from '../src/config/env.js';
import { createLogger } from '../src/config/logger.js';
import { migrate } from './migrations.js';

const logger = createLogger();
let pool;
try {
  const url = databaseUrl.safeParse(process.env.DATABASE_URL);
  if (!url.success) throw new Error('Set DATABASE_URL to a PostgreSQL URL');
  pool = databasePool(url.data, logger);
  await migrate(pool, logger);
} catch (error) {
  logger.error(
    { code: error.code },
    pool ? 'Migration failed' : 'Set DATABASE_URL to a PostgreSQL URL',
  );
  process.exitCode = 1;
} finally {
  await pool?.end();
}
