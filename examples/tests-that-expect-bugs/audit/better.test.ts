import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { record } from '#audit';
import { createPool } from '../database.ts';
import { setup } from './setup.ts';

test('a second write gets an answer while our own transaction is open', async () => {
  const pool = createPool();
  await setup(pool);
  const transaction = await pool.connect();
  try {
    await transaction.query('begin');
    await record(transaction, 'acme', 'refund approved');

    const second = record(pool, 'acme', 'email sent').then(() => 'stored', () => 'refused');
    const answer = await Promise.race([second, delay(3000, 'still waiting')]);
    assert.notEqual(answer, 'still waiting');
  } finally {
    await transaction.query('rollback');
    transaction.release();
    await pool.end();
  }
});
