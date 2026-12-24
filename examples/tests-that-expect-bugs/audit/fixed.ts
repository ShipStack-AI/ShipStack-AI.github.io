import pg, { type ClientBase, type Pool } from 'pg';

/** Takes the next number of the tenant. The lock on it is held until the transaction ends. */
export async function record(db: ClientBase | Pool, tenant: string, action: string): Promise<void> {
  if (db instanceof pg.Pool) return recordAlone(db, tenant, action);
  await db.query(
    `with head as (update heads set seq = seq + 1 where tenant = $1 returning seq)
     insert into entries select $1, seq, $2 from head`,
    [tenant, action],
  );
}

/**
 * Gives up after a second instead of waiting without end. The caller sees the error and can retry,
 * or pass its own transaction. A busy tenant can run into the same limit, so handle the error.
 */
async function recordAlone(pool: Pool, tenant: string, action: string): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('begin');
    await client.query(`set local lock_timeout = '1s'`);
    await record(client, tenant, action);
    await client.query('commit');
  } catch (error) {
    await client.query('rollback');
    throw error;
  } finally {
    client.release();
  }
}
