import assert from 'node:assert/strict';
import test from 'node:test';
import { issueKey } from '#keys';
import type { Key } from './types.ts';

test('a key cannot grant a scope that its creator lacks', () => {
  const creator: Key = { scopes: ['read'], environment: 'test', expiresAt: 1000 };
  assert.throws(() => issueKey(creator, { ...creator, scopes: ['read', 'write'] }), /exceeds its creator/);
});
