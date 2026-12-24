import assert from 'node:assert/strict';
import test from 'node:test';
import { inspect } from 'node:util';
import { issueKey } from '#keys';
import type { Key } from './types.ts';

const creator: Key = { scopes: ['read'], environment: 'test', expiresAt: 1000 };
const refused: Partial<Key>[] = [
  { scopes: ['read', 'write'] },
  { environment: 'live' },
  { environment: undefined },
  { expiresAt: 2000 },
  { expiresAt: null }, // never expires
  { expiresAt: undefined },
  { expiresAt: NaN },
];

test('a key can create an equal or a weaker key', () => {
  const strong: Key = { scopes: ['read', 'write'], environment: 'live', expiresAt: null };
  assert.deepEqual(issueKey(creator, creator), creator);
  assert.deepEqual(issueKey(strong, creator), creator);
});
for (const change of refused) {
  test(`a key cannot create one with ${inspect(change)}`, () => {
    const wanted = { ...creator, ...change } as Key;
    assert.throws(() => issueKey(creator, wanted), /exceeds its creator/);
  });
}
