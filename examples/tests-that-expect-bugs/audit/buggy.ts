import type { ClientBase, Pool } from 'pg';

/** Takes the next number of the tenant. The lock on it is held until the transaction ends. */
export async function record(db: ClientBase | Pool, tenant: string, action: string): Promise<void> {
  await db.query(
    `with head as (update heads set seq = seq + 1 where tenant = $1 returning seq)
     insert into entries select $1, seq, $2 from head`,
    [tenant, action],
  );
}
