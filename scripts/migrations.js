import { readdir, readFile } from 'node:fs/promises';
import { transaction } from '../src/config/database.js';

const directory = new URL('../database/migrations/', import.meta.url);

export async function migrate(pool, logger) {
  const files = (await readdir(directory))
    .filter((file) => /^\d+_.+\.sql$/.test(file))
    .sort();
  if (!files.length) throw new Error('No migrations found');

  const applied = await transaction(pool, logger, async (client) => {
    await client.query('SELECT pg_advisory_xact_lock($1)', [17260916]);
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT clock_timestamp()
    )`);
    const { rows } = await client.query('SELECT name FROM schema_migrations');
    const existing = new Set(rows.map(({ name }) => name));
    const applied = [];
    for (const file of files) {
      if (existing.has(file)) continue;
      await client.query(await readFile(new URL(file, directory), 'utf8'));
      await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [
        file,
      ]);
      applied.push(file);
    }
    return applied;
  });
  logger.info({ applied }, 'Migrations complete');
}
