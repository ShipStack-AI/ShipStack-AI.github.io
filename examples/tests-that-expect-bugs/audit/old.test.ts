import assert from 'node:assert/strict';
import test from 'node:test';
import { record } from '#audit';
import { createPool } from '../database.ts';
import { setup } from './setup.ts';

test('twenty writers at once get twenty numbers', async () => {
  const pool = createPool();
  try {
    await setup(pool);
    await Promise.all(Array.from({ length: 20 }, (_, i) => record(pool, 'acme', `action ${i}`)));
    const { rows } = await pool.query('select seq from entries order by seq');
    assert.deepEqual(rows.map((row) => row.seq), Array.from({ length: 20 }, (_, i) => i + 1));
  } finally {
    await pool.end();
  }
});
