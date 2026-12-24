import assert from 'node:assert/strict';
import test from 'node:test';
import { getPlan } from '#subscriptions';
import { connect } from '../database.ts';
import { first, second } from './migrations.ts';

test('a running server survives the migration', async () => {
  const admin = await connect();
  const server = await connect();
  try {
    await admin.query(first);
    assert.equal(await getPlan(server, 'ana'), 'pro');
    await admin.query(second); // the server is still connected
    await admin.query("update subscriptions set plan = 'free' where customer = 'ana'");
    assert.equal(await getPlan(server, 'ana'), 'free');
  } finally {
    await server.end();
    await admin.end();
  }
});
