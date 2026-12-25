// End to end: the real HTTP server, real Postgres and the real job queue. Only email is captured
// in memory, so the test can read the links. Run with `pnpm test` (set DATABASE_URL to override).
import { memoryEmailAdapter } from '@shipstack-ai/notifications/memory';
import { verify } from '@shipstack-ai/webhooks';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { type AddressInfo, connect } from 'node:net';
import { after, before, test } from 'node:test';
import pg from 'pg';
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
let server: Awaited<ReturnType<typeof startServer>>;
let config: ReturnType<typeof loadConfig>;
let db: pg.Pool;

before(async () => {
  const probe = createServer();
  const port = await listen(probe);
  probe.close();
  receiverUrl = `http://127.0.0.1:${await listen(receiver)}/hooks`;
  base = `http://127.0.0.1:${port}`;
  config = loadConfig({
    DEV_MODE: 'true',
    DATABASE_URL: process.env.DATABASE_URL,
    PORT: String(port),
    APP_URL: base,
    ALLOW_INSECURE_WEBHOOKS: 'true',
    TRUSTED_PROXY_HOPS: '1', // so that a test can use an address, and a rate limit, of its own
  });
  // Finished jobs are kept 2 seconds here, to check that they are really deleted.
  server = await startServer(config, { email, jobRetentionSeconds: 2, jobCleanupSeconds: 1 });
  db = new pg.Pool({ connectionString: config.databaseUrl });
});

after(async () => {
  await server?.stop();
  await db?.end();
  receiver.close();
});

async function call(
  path: string,
  options: { body?: unknown; cookie?: string; origin?: string; signature?: string; ip?: string } = {},
) {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) headers['content-type'] = 'application/json';
  if (options.cookie) headers.cookie = options.cookie;
  if (options.origin) headers.origin = options.origin;
  if (options.ip) headers['x-forwarded-for'] = options.ip;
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

const startedAt = new Date();
const password = 'correct horse battery staple';

/** Waits for the email with a link to `page`, opens the link and returns its token. */
async function openLink(address: string, page: string): Promise<string> {
  const link = await eventually(() =>
    email.sent
      .filter((m) => m.to.email === address)
      .flatMap((m) => m.text.match(/^http\S+$/m) ?? [])
      .map((url) => new URL(url))
      .find((url) => url.pathname === page),
  );
  assert.equal(link.origin, base);
  const res = await fetch(link);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('referrer-policy'), 'no-referrer');
  assert.match(await res.text(), /<input id="password" type="password"/);
  return link.searchParams.get('token')!;
}

/** Sign up with an address, open the emailed link, choose a password there, sign in. */
async function register(address: string): Promise<string> {
  assert.equal((await call('/auth/sign-up', { body: { email: address } })).status, 202);
  const token = await openLink(address, '/verify-email');
  assert.equal((await call('/auth/verify-email', { body: { token, password } })).status, 200);
  const signIn = await call('/auth/sign-in', { body: { email: address, password } });
  assert.equal(signIn.status, 200);
  return signIn.headers.get('set-cookie')!.split(';')[0]!;
}

test('the password is chosen through the emailed link only', async () => {
  const address = `link-${randomUUID().slice(0, 8)}@example.com`;
  const post = (path: string, body: object) => call(path, { body, ip: '203.0.113.7' });
  const signIn = (value: string) => post('/auth/sign-in', { email: address, password: value });

  const early = await post('/auth/sign-up', { email: address, password });
  assert.equal(early.status, 400);
  assert.equal(early.data.error.code, 'auth/invalid_argument');

  assert.equal((await post('/auth/sign-up', { email: address })).status, 202);
  const token = await openLink(address, '/verify-email');
  assert.equal(email.sent.filter((m) => m.to.email === address).length, 1); // none for the refusal
  assert.equal((await signIn(password)).status, 401);
  assert.equal((await post('/auth/verify-email', { token })).status, 400);
  // Neither opening the page nor the refused request used the link up.
  assert.equal((await post('/auth/verify-email', { token, password })).status, 200);
  const again = await post('/auth/verify-email', { token, password });
  assert.equal(again.data.error.code, 'auth/invalid_token');
  const cookie = (await signIn(password)).headers.get('set-cookie')!.split(';')[0]!;
  assert.equal((await call('/auth/session', { cookie })).data.user.email, address);

  // A reset works the same way, and ends the sessions.
  await post('/auth/password-reset/request', { email: address });
  const reset = { token: await openLink(address, '/reset-password'), password: `new ${password}` };
  assert.equal((await post('/auth/password-reset/confirm', reset)).status, 200);
  assert.equal((await call('/auth/session', { cookie })).data.user, null);
  assert.equal((await signIn(password)).status, 401);
  assert.equal((await signIn(reset.password)).status, 200);
});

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
  assert.equal((await put(upload.data.url, `${content} and more`)).ok, false);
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

/** A new user with a team of their own. */
async function newTeam() {
  const cookie = await register(`user-${randomUUID().slice(0, 8)}@example.com`);
  const team = await call('/teams', { body: { name: 'Team' }, cookie });
  assert.equal(team.status, 201);
  return { cookie, id: team.data.id as string, at: `/teams/${team.data.id}` };
}

// One address may only send 30 auth requests a minute, so these tests share two users.
test('an unknown price falls back to the free limit; writes are capped', async () => {
  const { cookie, id, at } = await newTeam();
  const fake = server.modules.fakeBilling!;
  const event = await fake.signedEvent(
    fake.subscriptionEvent('subscription.created', {
      id: `sub_${id}`,
      providerCustomerId: `cus_${id}`,
      priceIds: ['price_not_in_define_plans'],
      customerRefHint: id,
    }),
  );
  const delivered = await fetch(`${base}/billing/webhook`, {
    method: 'POST',
    headers: { 'x-fake-signature': event.signature },
    body: event.body,
  });
  assert.equal(delivered.status, 200);
  assert.equal((await call(`${at}/billing`, { cookie })).data.active, false);
  const statuses = [];
  for (let i = 0; i < 4; i++) {
    statuses.push((await call(`${at}/projects`, { body: { name: 'p' }, cookie })).status);
  }
  assert.deepEqual(statuses, [201, 201, 201, 402]);

  const hooks = await Promise.all(
    Array.from({ length: 7 }, () => call(`${at}/webhooks`, { body: { url: receiverUrl }, cookie })),
  );
  assert.ok(hooks.filter((r) => r.status === 201).length <= 5);
  assert.ok((await server.modules.webhooks.listEndpoints({ tenantId: id })).length <= 5);

  const upload = { fileName: 'a.txt', contentType: 'text/plain', size: 1 };
  let last = 0;
  for (let i = 0; i < 21; i++) {
    last = (await call(`${at}/uploads`, { body: upload, cookie })).status;
    if (i < 20) assert.ok(last === 201 || last === 429, `upload ${i}: ${last}`);
  }
  assert.notEqual(last, 201);

  // The other writes have the same limit, whatever they answer before it is reached.
  for (const [path, input] of [
    ['members', { email: 'nobody@example.com', role: 'member' }],
    ['billing/checkout', {}],
  ] as const) {
    const answers = await Promise.all(
      Array.from({ length: 25 }, () => call(`${at}/${path}`, { body: input, cookie })),
    );
    assert.ok(answers.some((r) => r.status === 429), `${path} has no limit`);
  }

  const teams = await Promise.all(
    Array.from({ length: 6 }, () => call('/teams', { body: { name: 'More' }, cookie })),
  );
  assert.equal(teams.filter((r) => r.status === 201).length, 4); // one exists already
});

test('no ownerless team, a deadline on shutdown, a taken port and old jobs', async () => {
  const cookie = await register(`user-${randomUUID().slice(0, 8)}@example.com`);
  const name = `broken-${randomUUID()}`;
  await db.query('ALTER TABLE shipstack_rbac_assignments RENAME TO assignments_away');
  try {
    assert.equal((await call('/teams', { body: { name }, cookie })).status, 500);
  } finally {
    await db.query('ALTER TABLE assignments_away RENAME TO shipstack_rbac_assignments');
  }
  assert.equal((await db.query('SELECT 1 FROM teams WHERE name = $1', [name])).rowCount, 0);

  // The port is taken by the running server.
  await assert.rejects(startServer(config, { email }), /EADDRINUSE/);

  const probe = createServer();
  const port = await listen(probe);
  probe.close();
  const second = await startServer({ ...config, port }, { email, shutdownMs: 300 });
  const socket = connect(port, '127.0.0.1');
  socket.on('error', () => {});
  socket.write('POST /teams HTTP/1.1\r\nHost: x\r\nContent-Length: 100\r\n\r\n{');
  await new Promise((done) => setTimeout(done, 200));
  const started = Date.now();
  await second.stop();
  assert.ok(Date.now() - started < 5000);
  socket.destroy();

  // Email jobs hold tokens: they must disappear once their retention is over.
  let left = -1;
  for (let i = 0; i < 100 && left !== 0; i++) {
    await new Promise((done) => setTimeout(done, 200));
    const { rows } = await db.query(
      "SELECT count(*)::int AS n FROM pgboss.job WHERE state = 'completed' AND created_on >= $1",
      [startedAt],
    );
    left = rows[0].n;
  }
  assert.equal(left, 0);
});
