import pg from 'pg';

export function databasePool(connectionString, logger, options = {}) {
  const pool = new pg.Pool({
    connectionString,
    connectionTimeoutMillis: 3000,
    statement_timeout: 5000,
    query_timeout: 7000,
    ...options,
  });
  pool.on('error', (error) => {
    logger.error(
      { databaseCode: error.code },
      'Idle database connection failed',
    );
  });
  return pool;
}

export function isQueryReadTimeout(error) {
  return !error.code && error.message === 'Query read timeout';
}

export async function transaction(pool, logger, work) {
  const client = await pool.connect();
  let discard;
  const onConnectionError = (error) => {
    if (discard) return;
    discard = error;
    logger.warn(
      { databaseCode: error.code },
      'Transaction database connection failed',
    );
  };
  client.on('error', onConnectionError);
  try {
    await client.query(
      'BEGIN ISOLATION LEVEL READ COMMITTED; SET LOCAL synchronous_commit TO on',
    );
    const result = await work(client);
    if (discard) throw discard;
    await client.query('COMMIT');
    return result;
  } catch (error) {
    const failure = discard ?? error;
    if (isQueryReadTimeout(failure)) discard = failure;
    // A client read timeout does not cancel the outstanding statement.
    if (!discard) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackError) {
        discard = rollbackError;
        logger.error(
          { databaseCode: rollbackError.code },
          'Database rollback failed',
        );
      }
    }
    throw failure;
  } finally {
    client.off('error', onConnectionError);
    client.release(discard);
  }
}
