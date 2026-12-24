import assert from 'node:assert/strict';
import test from 'node:test';
import { issueKey } from '#keys';
import type { Key } from './types.ts';

const creator: Key = { scopes: ['read'], environment: 'test', expiresAt: 1000 };
const stronger: Partial<Key>[] = [
  { scopes: ['read', 'write'] },
  { environment: 'live' },
  { expiresAt: 2000 },
  { expiresAt: null }, // never expires
];

test('a key can create an equal key', () => {
  assert.deepEqual(issueKey(creator, creator), creator);
});
for (const change of stronger) {
  test(`a key cannot create one with ${JSON.stringify(change)}`, () => {
    assert.throws(() => issueKey(creator, { ...creator, ...change }), /exceeds its creator/);
  });
}
