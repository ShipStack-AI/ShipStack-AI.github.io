// End to end: the real HTTP server, real Postgres and the real job queue. Only email is captured
// in memory, so the test can read the tokens. Run with `pnpm test` (set DATABASE_URL to override).
import { memoryEmailAdapter } from '@shipstack-ai/notifications/memory';
import { verify } from '@shipstack-ai/webhooks';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { loadConfig } from '../src/config.js';
import { startServer } from '../src/server.js';

const email = memoryEmailAdapter();
const received: { headers: Record<string, string>; body: string }[] = [];

/** Stands in for a customer's server receiving our webhooks. */
const receiver = createServer((req, res) => {
  let body = '';
  req.on('data', (chunk) => (body += chunk));
  req.on('end', () => {
    received.push({ headers: req.headers as Record<string, string>, body });
    res.end();
  });
});

const listen = (server: ReturnType<typeof createServer>) =>
  new Promise<number>((done) =>
    server.listen(0, '127.0.0.1', () => done((server.address() as AddressInfo).port)),
  );

let base = '';
let receiverUrl = '';
let stop: () => Promise<void>;

before(async () => {
  const probe = createServer();
  const port = await listen(probe);
  probe.close();
  receiverUrl = `http://127.0.0.1:${await listen(receiver)}/hooks`;
  base = `http://127.0.0.1:${port}`;
  const config = loadConfig({
    DATABASE_URL: process.env.DATABASE_URL,
    PORT: String(port),
    APP_URL: base,
    ALLOW_INSECURE_WEBHOOKS: 'true',
  });
  stop = await startServer(config, { email });
});

after(async () => {
  await stop?.();
  receiver.close();
});

async function call(
  path: string,
  options: { body?: unknown; cookie?: string; origin?: string; signature?: string } = {},
) {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) headers['content-type'] = 'application/json';
  if (options.cookie) headers.cookie = options.cookie;
  if (options.origin) headers.origin = options.origin;
  if (options.signature) headers['x-fake-signature'] = options.signature;
  const res = await fetch(`${base}${path}`, {
    method: options.body === undefined ? 'GET' : 'POST',
    headers,
    body: options.body === undefined ? null : JSON.stringify(options.body),
  });
  const data = (await res.json().catch(() => ({}))) as any;
  return { status: res.status, data, headers: res.headers };
}

/** Background work: poll until it has happened. */
async function eventually<T>(read: () => T | undefined): Promise<T> {
  for (let i = 0; i < 200; i++) {
    const value = read();
    if (value !== undefined) return value;
    await new Promise((done) => setTimeout(done, 100));
  }
  throw new Error('timed out waiting for background work');
}

const password = 'correct horse battery staple';

async function register(address: string): Promise<string> {
  assert.equal((await call('/auth/sign-up', { body: { email: address, password } })).status, 202);
  const mail = await eventually(() => email.sent.find((m) => m.to.email === address));
  const token = mail.text.split(': ')[1];
  assert.equal((await call('/auth/sign-in', { body: { email: address, password } })).status, 403);
  assert.equal((await call('/auth/verify-email', { body: { token } })).status, 200);
  const signIn = await call('/auth/sign-in', { body: { email: address, password } });
  assert.equal(signIn.status, 200);
  return signIn.headers.get('set-cookie')!.split(';')[0]!;
}

test('sign-up to plan upgrade', async () => {
  const run = randomUUID().slice(0, 8);
  const owner = await register(`owner-${run}@example.com`);
  const memberEmail = `member-${run}@example.com`;
  const member = await register(memberEmail);
  assert.equal(
    (await call('/auth/session', { cookie: owner })).data.user.email,
    `owner-${run}@example.com`,
  );

  // Teams and roles
  assert.equal((await call('/teams', { body: { name: 'Acme' } })).status, 401);
  assert.equal(
    (
      await call('/teams', {
        body: { name: 'Acme' },
        cookie: owner,
        origin: 'https://evil.example',
      })
    ).status,
    403,
  );
  const team = await call('/teams', { body: { name: 'Acme' }, cookie: owner });
  assert.equal(team.status, 201);
  const at = `/teams/${team.data.id}`;
  assert.equal((await call(`${at}/projects`, { cookie: member })).status, 403);
  await call(`${at}/members`, { body: { email: memberEmail, role: 'member' }, cookie: owner });
  assert.equal((await call(`${at}/projects`, { cookie: member })).status, 200);
  assert.equal((await call(`${at}/billing`, { cookie: member })).status, 403);

  // Webhook endpoint, then an event delivered by the worker with a valid signature
  const hook = await call(`${at}/webhooks`, { body: { url: receiverUrl }, cookie: owner });
  assert.equal(hook.status, 201);
  const create = (name: string, cookie = owner) =>
    call(`${at}/projects`, { body: { name }, cookie });
  assert.equal((await create('one', member)).status, 201);
  const delivery = await eventually(() => received[0]);
  const event = await verify(delivery, hook.data.secret);
  assert.equal((event.payload as { type: string }).type, 'project.created');

  // Plan entitlements: free allows 3, parallel requests cannot go past it
  const parallel = await Promise.all(['two', 'three', 'four', 'five'].map((n) => create(n)));
  assert.deepEqual(parallel.map((r) => r.status).sort(), [201, 201, 402, 402]);
  assert.equal(
    (await call('/billing/webhook', { body: { id: 'evt_forged' }, signature: '00' })).status,
    400,
  );
  const checkout = await call(`${at}/billing/checkout`, { body: {}, cookie: owner });
  assert.match(checkout.data.url, /^https:\/\/checkout\.fake\.test\//);
  assert.equal(
    (await call(`/dev${at}/upgrade`, { body: {}, cookie: owner })).data.status,
    'processed',
  );
  assert.equal((await call(`${at}/billing`, { cookie: owner })).data.planId, 'pro');
  assert.equal((await create('six')).status, 201);

  // One signed upload, then a signed download
  const content = 'hello from the smoke test';
  const upload = await call(`${at}/uploads`, {
    body: { fileName: 'note.txt', contentType: 'text/plain', size: content.length },
    cookie: member,
  });
  assert.equal(upload.status, 201);
  const put = (url: string, body: string) =>
    fetch(url, { method: 'PUT', headers: upload.data.headers, body });
  assert.equal((await put(upload.data.url, `${content} and more`)).status, 403);
  assert.equal((await put(`${upload.data.url}x`, content)).status, 403);
  assert.equal((await put(upload.data.url, content)).status, 200);
  const files = await call(`${at}/files`, { cookie: owner });
  const download = await fetch(files.data.files[0].url);
  assert.equal(await download.text(), content);
  assert.equal(download.headers.get('x-content-type-options'), 'nosniff');

  // Rate limits: on an API route, and inside auth
  let last = await create('more');
  for (let i = 0; i < 25 && last.status !== 429; i++) last = await create('more');
  assert.equal(last.status, 429);
  assert.ok(Number(last.headers.get('retry-after')) > 0);

  let guess = 0;
  for (let i = 0; i < 12 && guess !== 429; i++) {
    guess = (
      await call('/auth/sign-in', { body: { email: memberEmail, password: 'wrong password here' } })
    ).status;
  }
  assert.equal(guess, 429);

  assert.equal((await call('/auth/sign-out', { body: {}, cookie: owner })).status, 200);
  assert.equal((await call('/auth/session', { cookie: owner })).data.user, null);
});
