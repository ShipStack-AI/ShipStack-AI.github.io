import { readdir, readFile } from 'node:fs/promises';
import pg from 'pg';

/** Modules that ship SQL. jobs (pg-boss) creates its own tables when it starts. */
const MODULES_WITH_SQL = ['auth', 'rbac', 'billing', 'webhooks'];

export function createPool(connectionString: string): pg.Pool {
  const pool = new pg.Pool({ connectionString });
  // An idle client losing its connection must not crash the process.
  pool.on('error', (err) => console.error('postgres pool error', err.message));
  return pool;
}

/**
 * Applies every .sql file once: first the ones shipped inside the installed packages, then the
 * application's own. One transaction, under an advisory lock so two instances cannot race.
 */
export async function migrate(pool: pg.Pool): Promise<void> {
  const folders = [
    ...MODULES_WITH_SQL.map((name) => ({
      name,
      url: new URL('../migrations/', import.meta.resolve(`@shipstack-ai/${name}`)),
    })),
    { name: 'app', url: new URL('../migrations/', import.meta.url) },
  ];

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT pg_advisory_xact_lock(hashtext('example-migrate'))");
    await client.query('CREATE TABLE IF NOT EXISTS app_migrations (id text PRIMARY KEY)');
    for (const folder of folders) {
      for (const file of (await readdir(folder.url)).filter((f) => f.endsWith('.sql')).sort()) {
        const id = `${folder.name}/${file}`;
        const done = await client.query('SELECT 1 FROM app_migrations WHERE id = $1', [id]);
        if (done.rowCount) continue;
        await client.query(await readFile(new URL(file, folder.url), 'utf8'));
        await client.query('INSERT INTO app_migrations (id) VALUES ($1)', [id]);
        console.log(`migrated ${id}`);
      }
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/** Runs `work` in one transaction that holds a lock named `key`. Use only `db` inside it. */
export async function withLock<T>(
  pool: pg.Pool,
  key: string,
  work: (db: pg.PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [key]);
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}
