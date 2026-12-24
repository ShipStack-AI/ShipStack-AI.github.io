import assert from 'node:assert/strict';
import test from 'node:test';
import { getPlan } from '#subscriptions';
import { connect } from '../database.ts';
import { first, second } from './migrations.ts';

test('reads the plan after all migrations', async () => {
  const admin = await connect();
  await admin.query(first);
  await admin.query(second);
  await admin.end();

  const server = await connect();
  try {
    assert.equal(await getPlan(server, 'ana'), 'pro');
  } finally {
    await server.end();
  }
});
