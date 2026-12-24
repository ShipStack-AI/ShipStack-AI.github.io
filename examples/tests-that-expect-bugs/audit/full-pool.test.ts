import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { record } from '#audit';
import { createPool } from '../database.ts';
import { setup } from './setup.ts';

test('a write gets an error when open transactions use every connection', async () => {
  const pool = createPool();
  await setup(pool);
  const transactions = await Promise.all(Array.from({ length: 10 }, () => pool.connect()));
  try {
    for (const transaction of transactions) await transaction.query('begin');
    const write = record(pool, 'acme', 'email sent').then(() => 'stored', (error) => error.message);
    const answer = await Promise.race([write, delay(3000, 'still waiting')]);
    assert.match(answer, /timeout exceeded when trying to connect/);
  } finally {
    for (const transaction of transactions) {
      await transaction.query('rollback');
      transaction.release();
    }
    await pool.end();
  }
});
