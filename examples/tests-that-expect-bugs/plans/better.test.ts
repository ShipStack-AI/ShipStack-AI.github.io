import assert from 'node:assert/strict';
import test from 'node:test';
import { featuresFor } from '#plans';
import { atLimit } from './catalog.ts';

test('an unknown price does not remove the limit', () => {
  const { projects } = featuresFor(['price_from_2023']);
  assert.equal(atLimit(1_000_000, projects), true, 'a million projects are allowed');
});
