import assert from 'node:assert/strict';
import test from 'node:test';
import { featuresFor } from '#plans';

test('an unknown price grants nothing', () => {
  assert.deepEqual(featuresFor(['price_from_2023']), {});
});
