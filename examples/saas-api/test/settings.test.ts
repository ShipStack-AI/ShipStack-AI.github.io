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

test('client address: one IPv6 network counts as one client', () => {
  // A single customer usually gets a /64, so every address in it shares a limit.
  const network = clientIp('2001:db8:1:2::1', undefined, 0);
  assert.equal(clientIp('2001:db8:1:2:ffff:eeee:dddd:cccc', undefined, 0), network);
  assert.equal(clientIp('10.0.0.1', '2001:0DB8:1:2::99', 1), network);
  assert.notEqual(clientIp('2001:db8:1:3::1', undefined, 0), network);
  assert.notEqual(clientIp('2001:db8::1:2', undefined, 0), network);
  // The IPv6 spelling of an IPv4 address, as a server listening on :: reports it.
  assert.equal(clientIp('::ffff:203.0.113.7', undefined, 0), '203.0.113.7');
  assert.equal(clientIp('fe80::1%eth0', undefined, 0), clientIp('fe80::2', undefined, 0));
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
