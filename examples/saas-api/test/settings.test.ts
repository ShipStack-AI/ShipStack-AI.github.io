// The settings that decide who is trusted. No database needed.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clientIp } from '../src/client-ip.js';
import { loadConfig } from '../src/config.js';

test('client address: the header is ignored without trusted proxies', () => {
  assert.equal(clientIp('10.0.0.1', '1.1.1.1', 0), '10.0.0.1');
});

test('client address: counted from the right, never the leftmost entry', () => {
  const header = '6.6.6.6, 203.0.113.7, 10.0.0.2';
  assert.equal(clientIp('10.0.0.1', header, 1), '10.0.0.2');
  assert.equal(clientIp('10.0.0.1', header, 2), '203.0.113.7');
  assert.equal(clientIp('10.0.0.1', '203.0.113.7', 2), '10.0.0.1');
  assert.equal(clientIp('10.0.0.1', 'not-an-address', 1), '10.0.0.1');
});

test('development features are opt-in and only for this machine', () => {
  assert.throws(() => loadConfig({}), /SMTP_HOST/);
  assert.equal(loadConfig({ DEV_MODE: 'true' }).host, '127.0.0.1');
  for (const unsafe of [
    { NODE_ENV: 'production' },
    { APP_URL: 'https://app.example.com' },
    { HOST: '0.0.0.0' },
  ]) {
    assert.throws(() => loadConfig({ DEV_MODE: 'true', ...unsafe }), /DEV_MODE/);
  }
  assert.throws(() => loadConfig({ DEV_MODE: 'true', TRUSTED_PROXY_HOPS: 'yes' }), /HOPS/);
});
