import assert from 'node:assert/strict';
import test from 'node:test';
import { featuresFor } from '#plans';

test('a newer unknown price does not hide a paid plan', () => {
  assert.deepEqual(featuresFor(['price_pro', 'price_from_2023']), { projects: 100 }, 'the paid plan is lost');
});
