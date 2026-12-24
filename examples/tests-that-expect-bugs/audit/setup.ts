import type { Pool } from 'pg';

/** One row per tenant holds the last number. Its lock keeps the numbers in order. */
export const setup = (pool: Pool) =>
  pool.query(`
    create table heads (tenant text primary key, seq int not null);
    create table entries (tenant text, seq int, action text not null, primary key (tenant, seq));
    insert into heads values ('acme', 0)`);
