import assert from 'node:assert/strict';
import test from 'node:test';
import { featuresFor } from '#plans';
import { atLimit } from './catalog.ts';

test('an unknown price gets the default limit of three projects', () => {
  const { projects } = featuresFor(['price_from_2023']);
  assert.equal(atLimit(3, projects), true, 'there is no limit');
  assert.equal(atLimit(2, projects), false, 'the limit is too low');
});
