import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { record } from '#audit';
import { createPool } from '../database.ts';
import { setup } from './setup.ts';

test('a second write is refused while our own transaction is open', async () => {
  const pool = createPool();
  await setup(pool);
  const transaction = await pool.connect();
  try {
    await transaction.query('begin');
    await record(transaction, 'acme', 'refund approved');

    const second = record(pool, 'acme', 'email sent').then(
      () => 'stored',
      (error) => error.code,
    );
    const answer = await Promise.race([second, delay(3000, 'still waiting')]);
    assert.equal(answer, '55P03'); // Postgres: lock not available

    await transaction.query('commit');
    await record(pool, 'acme', 'email sent'); // the retry
    const { rows } = await pool.query('select action from entries order by seq');
    assert.deepEqual(rows.map((row) => row.action), ['refund approved', 'email sent']);
  } finally {
    await transaction.query('rollback');
    transaction.release();
    await pool.end();
  }
});
