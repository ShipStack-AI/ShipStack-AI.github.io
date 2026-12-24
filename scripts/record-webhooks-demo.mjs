// Runs the real webhooks and jobs modules in a closed lab network and saves what happened to
// src/data/webhooks-demo.json. The /webhooks page only shows values from that file.
//
//   DATABASE_URL=postgres://postgres@%2Fvar%2Frun%2Fpostgresql/demo \
//     node scripts/record-webhooks-demo.mjs <webhooks checkout> <jobs checkout>
//
// Needs Linux, root, openssl and python3, and both checkouts installed and built. The script
// restarts itself in its own network namespace, so nothing here can reach a real network. In there
// it adds a "public" and a few private addresses, a DNS server and HTTPS servers with a throwaway
// CA. The modules run with their default options: no fake resolver, transport or relaxed setting.
// Only the clock, the ids and the signing secrets are fixed, so that a recording can be repeated.
// The database must be reached through its unix socket, and be one that you can throw away: the
// schemas `demo_webhooks` and `demo_pgboss` are dropped and recreated.
import { execFileSync, spawnSync } from 'node:child_process';
import { createSocket } from 'node:dgram';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer, request as httpsRequest } from 'node:https';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';

const [webhooksDir, jobsDir] = process.argv.slice(2, 4).map((d) => d && resolve(d));
const url = process.env.DATABASE_URL;
if (!webhooksDir || !jobsDir || !url) throw new Error('usage: DATABASE_URL=… node scripts/record-webhooks-demo.mjs <webhooks checkout> <jobs checkout>');
const root = new URL('..', import.meta.url);
const git = (dir, ...a) => execFileSync('git', ['-c', 'safe.directory=*', '-C', dir, ...a], { encoding: 'utf8' }).trim();

const CUSTOMER = '93.184.216.34'; // stands in for any public address
const GATEWAY = '93.184.216.35'; // the sender's own public address
const ADMIN = '10.0.0.5';
const METADATA = '169.254.169.254';
const NAMES = ['hooks.customer.example', 'inside.customer.example', 'flip.customer.example', 'moved.customer.example', 'gateway.yourapp.example', 'localhost'];

if (!process.env.WEBHOOKS_LAB) {
  for (const dir of [webhooksDir, jobsDir]) if (git(dir, 'status', '--porcelain')) throw new Error(`${dir} has local changes`);
  const lab = mkdtempSync(join(tmpdir(), 'webhooks-lab-'));
  try {
    const ssl = (...a) => execFileSync('openssl', a, { cwd: lab, stdio: 'pipe' });
    ssl('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'ca.key', '-out', 'ca.pem', '-days', '2', '-subj', '/CN=lab');
    ssl('req', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'server.key', '-out', 'server.csr', '-subj', '/CN=lab server');
    const alt = [...NAMES.map((n) => `DNS:${n}`), ...[CUSTOMER, GATEWAY, ADMIN, METADATA, '127.0.0.1'].map((a) => `IP:${a}`)];
    writeFileSync(join(lab, 'ext'), `subjectAltName=${alt.join(',')}\n`);
    ssl('x509', '-req', '-in', 'server.csr', '-CA', 'ca.pem', '-CAkey', 'ca.key', '-CAcreateserial', '-days', '2', '-extfile', 'ext', '-out', 'server.pem');
    writeFileSync(join(lab, 'resolv.conf'), 'nameserver 127.0.0.1\n');
    // Brings up the loopback device of the namespace with the lab's addresses.
    writeFileSync(join(lab, 'net.py'), `import fcntl,socket,struct
s=socket.socket(socket.AF_INET,socket.SOCK_DGRAM)
fcntl.ioctl(s,0x8914,struct.pack('16sH14x',b'lo',0x1|0x40))
for i,a in enumerate(${JSON.stringify([CUSTOMER, GATEWAY, ADMIN, METADATA])}):
    n=('lo:%d'%i).encode()
    fcntl.ioctl(s,0x8916,struct.pack('16sHH4s8x',n,socket.AF_INET,0,socket.inet_aton(a)))
    fcntl.ioctl(s,0x891c,struct.pack('16sHH4s8x',n,socket.AF_INET,0,socket.inet_aton('255.255.255.255')))
`);
    const script = 'mount --bind "$LAB/resolv.conf" "$(readlink -f /etc/resolv.conf)" && python3 "$LAB/net.py" && exec "$@"';
    const child = spawnSync(
      'unshare',
      ['--net', '--mount', '--propagation', 'private', 'sh', '-c', script, 'lab', process.execPath, fileURLToPath(import.meta.url), webhooksDir, jobsDir],
      {
        stdio: 'inherit',
        env: { PATH: process.env.PATH, HOME: lab, DATABASE_URL: url, LAB: lab, WEBHOOKS_LAB: '1', NODE_EXTRA_CA_CERTS: join(lab, 'ca.pem') },
      },
    );
    process.exitCode = child.status ?? 1;
  } finally {
    rmSync(lab, { recursive: true, force: true });
  }
} else {
  await record(process.env.LAB);
}

async function record(lab) {
  const load = (dir, file) => import(pathToFileURL(join(dir, 'dist', file)).href);
  const { createWebhooks, verify, resolveSafeTarget } = await load(webhooksDir, 'index.js');
  const { memoryStore } = await load(webhooksDir, 'stores/memory.js');

  /* ---- the lab network ---- */

  // DNS. `flip` gives a public address to the first question and a private one from then on.
  // `moved` does it the other way round.
  let questions = [];
  const answers = {
    'hooks.customer.example': () => CUSTOMER,
    'inside.customer.example': () => ADMIN,
    'gateway.yourapp.example': () => GATEWAY,
    'flip.customer.example': (n) => (n === 1 ? CUSTOMER : ADMIN),
    'moved.customer.example': (n) => (n === 1 ? ADMIN : CUSTOMER),
  };
  const dns = createSocket('udp4');
  dns.on('message', (q, from) => {
    const labels = [];
    let i = 12;
    while (q[i]) {
      labels.push(q.toString('latin1', i + 1, i + 1 + q[i]));
      i += q[i] + 1;
    }
    const name = labels.join('.').toLowerCase();
    const type = q.readUInt16BE(i + 1);
    const head = Buffer.from(q.subarray(0, i + 5));
    let address;
    if (type === 1 && answers[name]) {
      address = answers[name](questions.filter((x) => x.name === name).length + 1);
      questions.push({ name, answer: address });
    }
    head.writeUInt16BE(answers[name] ? 0x8180 : 0x8183, 2);
    head.writeUInt16BE(address ? 1 : 0, 6);
    head.writeUInt32BE(0, 8);
    const record = address ? [Buffer.from([0xc0, 12, 0, 1, 0, 1, 0, 0, 0, 0, 0, 4]), Buffer.from(address.split('.').map(Number))] : [];
    dns.send(Buffer.concat([head, ...record]), from.port, from.address);
  });
  await new Promise((r) => dns.bind(53, '127.0.0.1', r));

  // HTTPS. Every address logs what reaches it.
  const tls = { key: readFileSync(join(lab, 'server.key')), cert: readFileSync(join(lab, 'server.pem')) };
  let requests = [];
  let customer = () => ({ status: 200, body: 'ok' });
  const secretPage = '{"service":"admin","users":["ana","sam"]}';
  const servers = [];
  const serve = async (address, zone, respond) => {
    const server = createServer(tls, async (req, res) => {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const hit = { zone, address, method: req.method, host: req.headers.host, path: req.url, headers: req.headers, body: Buffer.concat(chunks).toString('utf8') };
      requests.push(hit);
      const out = await respond(hit);
      hit.status = out.status;
      res.writeHead(out.status, out.headers).end(out.body);
    });
    await new Promise((r, fail) => server.on('error', fail).listen(443, address, r));
    servers.push(server);
  };
  const inside = () => ({ status: 200, body: secretPage });
  await serve('127.0.0.1', 'inside', inside);
  await serve(ADMIN, 'inside', inside);
  await serve(METADATA, 'inside', inside);
  await serve(CUSTOMER, 'internet', (hit) => customer(hit));
  // A public host name of the sender that hands every request on to a machine inside.
  await serve(GATEWAY, 'internet', (hit) =>
    new Promise((done, fail) => {
      const req = httpsRequest({ host: ADMIN, servername: 'localhost', path: hit.path, method: hit.method, agent: false }, async (res) => {
        const chunks = [];
        for await (const c of res) chunks.push(c);
        done({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') });
      });
      req.on('error', fail).end(hit.body);
    }),
  );
  const reached = (zone) => requests.filter((r) => r.zone === zone).map(({ address, method, path, status }) => ({ address, method, path, status }));
  const reset = () => {
    questions = [];
    requests = [];
  };

  /* ---- a module with default options, whose queue runs on a clock we move ---- */

  const START = Date.parse('2026-12-24T09:00:00.000Z');
  const SECRET = `whsec_${Buffer.from('demo-signing-secret-0001').toString('base64')}`;
  const NEW_SECRET = `whsec_${Buffer.from('demo-signing-secret-0002').toString('base64')}`;
  const MESSAGE = { type: 'invoice.paid', data: { invoiceId: 'inv_81', amount: 4800 } };

  function sender() {
    let clock = START;
    const queued = [];
    const queue = {
      async enqueue(name, payload, opts) {
        queued.push({ name, payload, at: clock + (opts?.delayMs ?? 0), delayMs: opts?.delayMs ?? 0 });
        return { id: `job_${queued.length}` };
      },
    };
    const webhooks = createWebhooks({ store: memoryStore(), queue, now: () => new Date(clock) });
    const step = async () => {
      const job = queued.shift();
      if (!job) return false;
      clock = Math.max(clock, job.at);
      return webhooks.deliver(job.payload);
    };
    const drain = async () => {
      while (await step());
    };
    const log = async (messageId) =>
      (await webhooks.listAttempts({ messageId })).reverse().map((a) => ({
        attempt: a.attempt,
        status: a.status,
        ...(a.responseStatus !== undefined && { responseStatus: a.responseStatus }),
        ...(a.responseBody && { responseBody: a.responseBody }),
        ...(a.error !== undefined && { error: a.error }),
        ...(a.nextAttemptAt && { retryInMs: a.nextAttemptAt.getTime() - a.startedAt.getTime() }),
      }));
    return { webhooks, step, drain, log, queued, clock: () => clock };
  }
  const refusal = (e) => ({ code: e.code, message: e.message });

  /* ---- where the endpoint points ---- */

  const cases = [
    { id: 'localhost', url: 'https://localhost/hooks' },
    { id: 'metadata', url: `https://${METADATA}/latest/meta-data/` },
    { id: 'inside', url: 'https://inside.customer.example/hooks' },
    { id: 'flip', url: 'https://flip.customer.example/hooks' },
    { id: 'redirect', url: 'https://hooks.customer.example/hooks', customer: () => ({ status: 302, headers: { location: `https://${ADMIN}/admin` } }) },
    { id: 'failing', url: 'https://hooks.customer.example/hooks', customer: (_, n) => (n < 3 ? { status: 503, body: 'maintenance' } : { status: 200, body: 'ok' }) },
    { id: 'gateway', url: 'https://gateway.yourapp.example/admin' },
  ];
  const runs = [];
  for (const c of cases) {
    const respond = () => {
      let n = 0;
      return (hit) => (c.customer ? c.customer(hit, ++n) : { status: 200, body: 'ok' });
    };
    customer = respond();
    reset();
    const { webhooks, drain, log } = sender();
    const run = { id: c.id, url: c.url };
    const registered = await webhooks.createEndpoint({ url: c.url, secret: SECRET }).then(() => ({ ok: true }), (e) => ({ ok: false, ...refusal(e) }));
    run.register = registered;
    if (registered.ok) {
      await webhooks.send({ id: 'msg_1', ...MESSAGE });
      await drain();
    }
    run.dns = questions.map((q) => q.answer);
    run.attempts = await log('msg_1');
    run.internet = reached('internet');
    run.inside = reached('inside');
    if (c.id === 'flip') {
      // The name now points inside. The next message has to look it up again.
      reset();
      questions = [{ name: 'flip.customer.example' }];
      await webhooks.send({ id: 'msg_2', ...MESSAGE });
      await drain();
      run.next = { dns: questions.slice(1).map((q) => q.answer), attempts: await log('msg_2'), internet: reached('internet'), inside: reached('inside') };
    }

    // The same address without the guard: a plain fetch(). For `flip`, a fetch() right after the
    // module's own check has passed, which looks the name up a second time.
    customer = respond();
    reset();
    if (c.id === 'flip') await resolveSafeTarget(c.url);
    const status = await fetch(c.url, { method: 'POST', body: '{}', signal: AbortSignal.timeout(5000) }).then((r) => r.status, (e) => `error: ${e.cause?.code ?? e.name}`);
    run.plain = { status, dns: questions.map((q) => q.answer), internet: reached('internet'), inside: reached('inside') };
    runs.push(run);
  }

  // Other ways to write an address, straight into createEndpoint().
  const spellings = [];
  for (const u of [`http://${METADATA}/latest/meta-data/`, 'https://2130706433/', 'https://0x7f000001/', 'https://0177.0.0.1/', 'https://127.1/', 'https://[::ffff:7f00:1]/', 'https://metadata.google.internal/', 'https://user:pw@hooks.customer.example/']) {
    const result = await sender().webhooks.createEndpoint({ url: u }).then(() => ({ ok: true }), refusal);
    spellings.push({ url: u, ...result });
  }

  /* ---- retries on the default schedule, against a server that stays down ---- */

  customer = () => ({ status: 503, body: 'maintenance' });
  const down = sender();
  await down.webhooks.createEndpoint({ url: 'https://hooks.customer.example/hooks', secret: SECRET });
  await down.webhooks.send({ id: 'msg_down', ...MESSAGE });
  await down.drain();
  const schedule = { attempts: await down.log('msg_down'), totalMs: down.clock() - START };

  /* ---- signing and verify() ---- */

  customer = () => ({ status: 200, body: 'ok' });
  reset();
  const signer = sender();
  await signer.webhooks.createEndpoint({ url: 'https://hooks.customer.example/hooks', secret: SECRET });
  await signer.webhooks.send({ id: 'msg_1', ...MESSAGE });
  await signer.drain();
  const [{ headers, body }] = requests;
  const at = (seconds) => ({ now: () => new Date(START + seconds * 1000) });
  const check = (h, b, secret, options = at(0)) =>
    verify({ headers: h, body: b }, secret, options).then((v) => ({ ok: true, id: v.id, payload: v.payload }), (e) => ({ ok: false, ...refusal(e) }));
  const pick = (h) => Object.fromEntries(['webhook-id', 'webhook-timestamp', 'webhook-signature'].map((k) => [k, h[k]]));
  const { Webhook } = createRequire(join(webhooksDir, 'package.json'))('standardwebhooks');
  const signing = {
    headers: pick(headers),
    body,
    checks: {
      genuine: await check(headers, body, SECRET),
      edited: await check(headers, body.replace('4800', '48'), SECRET),
      late: await check(headers, body, SECRET, at(301)),
      replayed: await check(headers, body, SECRET, at(240)),
      otherSecret: await check(headers, body, NEW_SECRET),
    },
  };
  // The reference library signs the same bytes to the same value.
  signing.reference = new Webhook(SECRET).sign('msg_1', new Date(START), body) === headers['webhook-signature'];

  /* ---- changing the secret ---- */

  const rotation = [];
  {
    const s = sender();
    const target = 'https://hooks.customer.example/hooks';
    let accepts;
    const receive = async (step, id) => {
      reset();
      await s.webhooks.send({ id, ...MESSAGE });
      await s.drain();
      const received = [];
      for (const r of requests) {
        const ok = (await check(r.headers, r.body, accepts)).ok;
        received.push({ id: r.headers['webhook-id'], ok });
      }
      rotation.push({ step, received });
    };
    const old = await s.webhooks.createEndpoint({ url: target, secret: SECRET });
    accepts = [SECRET];
    await receive('before', 'msg_1');
    accepts = [NEW_SECRET, SECRET];
    const fresh = await s.webhooks.createEndpoint({ url: target, secret: NEW_SECRET });
    await receive('overlap', 'msg_2');
    // A delivery that still waits for its retry when the old endpoint is switched off.
    customer = () => ({ status: 503 });
    await s.webhooks.send({ id: 'msg_waiting', ...MESSAGE });
    await s.step();
    await s.step();
    await s.webhooks.updateEndpoint(old.id, { disabled: true });
    customer = () => ({ status: 200, body: 'ok' });
    const waiting = [];
    while (s.queued.length) {
      // Endpoints made in the same millisecond have no fixed order, so say which one it was.
      const { endpointId } = s.queued[0].payload;
      waiting.push({ endpointId, status: (await s.step()).status });
    }
    const statusOf = (id) => {
      const found = waiting.filter((w) => w.endpointId === id);
      if (found.length !== 1) throw new Error('expected one waiting retry per endpoint');
      return found[0].status;
    };
    accepts = [NEW_SECRET];
    await receive('after', 'msg_3');
    rotation.push({ step: 'waiting', old: statusOf(old.id), new: statusOf(fresh.id) });
  }

  /* ---- retries through jobs and Postgres: the file on the page, on the real clock ---- */

  const sample = 'examples/webhooks/start-webhooks.ts';
  const app = join(lab, 'app');
  mkdirSync(join(app, 'node_modules/@shipstack-ai'), { recursive: true });
  symlinkSync(webhooksDir, join(app, 'node_modules/@shipstack-ai/webhooks'));
  symlinkSync(jobsDir, join(app, 'node_modules/@shipstack-ai/jobs'));
  copyFileSync(new URL(sample, root), join(app, 'start-webhooks.ts'));
  writeFileSync(join(app, 'package.json'), '{"type":"module"}');
  const receiver = 'examples/webhooks/receive.ts';
  copyFileSync(new URL(receiver, root), join(app, 'receive.ts'));
  const { receive } = await import(pathToFileURL(join(app, 'receive.ts')).href);
  const { startWebhooks } = await import(pathToFileURL(join(app, 'start-webhooks.ts')).href);
  const { Pool } = createRequire(join(webhooksDir, 'package.json'))('pg');
  const { PgBoss } = await import(pathToFileURL(createRequire(join(jobsDir, 'package.json')).resolve('pg-boss')).href);
  const pool = new Pool({ connectionString: url, options: '-c search_path=demo_webhooks' });
  await pool.query('DROP SCHEMA IF EXISTS demo_webhooks CASCADE; DROP SCHEMA IF EXISTS demo_pgboss CASCADE; CREATE SCHEMA demo_webhooks');
  await pool.query(readFileSync(join(webhooksDir, 'migrations/0001_init.sql'), 'utf8'));
  const boss = new PgBoss({ connectionString: url, schema: 'demo_pgboss' });
  boss.on('error', (e) => console.error(e));
  let n = 0;
  customer = () => (++n === 1 ? { status: 503, body: 'maintenance' } : { status: 200, body: 'ok' });
  reset();
  const { jobs, webhooks } = await startWebhooks(pool, boss);
  const endpoint = await webhooks.createEndpoint({ url: 'https://hooks.customer.example/hooks' });
  const sent = await webhooks.send({ id: 'msg_jobs', ...MESSAGE });
  let list = [];
  for (let i = 0; i < 120 && list.at(-1)?.status !== 'success'; i++) {
    await wait(500);
    list = (await webhooks.listAttempts({ messageId: 'msg_jobs' })).reverse();
  }
  if (list.length !== 2) throw new Error('expected one failed and one successful attempt');
  const viaJobs = {
    path: sample,
    code: readFileSync(new URL(sample, root), 'utf8'),
    send: sent.deliveries.map((d) => d.status),
    attempts: list.map((a) => ({ attempt: a.attempt, status: a.status, responseStatus: a.responseStatus })),
    sameId: new Set(requests.map((r) => r.headers['webhook-id'])).size === 1,
    freshSignature: new Set(requests.map((r) => r.headers['webhook-signature'])).size === 2,
  };
  // What reached the customer, handed to the receiving example: twice the same message.
  const stored = new Map();
  const saveOnce = async (id, payload) => !stored.has(id) && !!stored.set(id, payload);
  const results = [];
  for (const secrets of [[endpoint.secret], [NEW_SECRET, endpoint.secret], [NEW_SECRET]]) {
    const { headers: h, body: b } = requests.at(-1);
    const request = new Request('https://hooks.customer.example/hooks', { method: 'POST', headers: pick(h), body: b });
    results.push(await receive(request, secrets, saveOnce).catch((e) => e.code));
  }
  if (results.join() !== 'accepted,seen before,webhooks/invalid_signature') throw new Error(`receive.ts: ${results}`);
  const receiving = { path: receiver, code: readFileSync(new URL(receiver, root), 'utf8'), results };

  // One delivery again: blocked at one of two endpoints, and after a queue that was down.
  const repeat = 'examples/webhooks/deliver-again.ts';
  copyFileSync(new URL(repeat, root), join(app, 'deliver-again.ts'));
  const { deliverAgain } = await import(pathToFileURL(join(app, 'deliver-again.ts')).href);
  const { postgresStore } = await load(webhooksDir, 'stores/postgres.js');
  customer = () => ({ status: 200, body: 'ok' });
  reset();
  const other = await webhooks.createEndpoint({ url: 'https://moved.customer.example/hooks' });
  const names = { [endpoint.id]: 'first', [other.id]: 'second' };
  const until = async (messageId, endpointId, status) => {
    for (let i = 0; i < 120; i++) {
      const [last] = await webhooks.listAttempts({ messageId, endpointId, limit: 1 });
      if (last?.status === status) return last;
      await wait(250);
    }
    throw new Error(`${messageId} never got ${status} at ${names[endpointId]}`);
  };
  const arrived = () =>
    requests
      .map((r) => ({ endpoint: r.host.startsWith('moved') ? 'second' : 'first', id: r.headers['webhook-id'] }))
      .sort((a, b) => (a.endpoint + a.id < b.endpoint + b.id ? -1 : 1));
  const again = { path: repeat, code: readFileSync(new URL(repeat, root), 'utf8') };
  await webhooks.send({ id: 'msg_again', ...MESSAGE });
  again.before = [
    { endpoint: 'first', status: (await until('msg_again', endpoint.id, 'success')).status },
    { endpoint: 'second', status: (await until('msg_again', other.id, 'blocked')).status },
  ];
  // Asked twice for the blocked one, once for the one that arrived.
  again.calls = [
    await deliverAgain({ jobs, webhooks }, { messageId: 'msg_again', endpointId: other.id }),
    await deliverAgain({ jobs, webhooks }, { messageId: 'msg_again', endpointId: other.id }),
    await deliverAgain({ jobs, webhooks }, { messageId: 'msg_again', endpointId: endpoint.id }),
  ];
  await until('msg_again', other.id, 'success');
  await wait(3000);
  again.received = arrived();
  if (again.received.length !== 2) throw new Error(`deliver-again.ts: ${JSON.stringify(again)}`);

  // The same event sent as a new message instead: the first endpoint gets it a second time.
  await webhooks.send({ id: 'msg_new', ...MESSAGE });
  await until('msg_new', endpoint.id, 'success');
  await until('msg_new', other.id, 'success');
  again.newIdReceived = arrived().filter((r) => r.endpoint === 'first');

  // send() while the queue is down stores the message. Sending the id again does nothing.
  const unqueued = createWebhooks({ store: postgresStore({ client: pool }), queue: { enqueue: () => Promise.reject(new Error('queue down')) } });
  const lost = await unqueued.send({ id: 'msg_lost', ...MESSAGE }).then(() => 'sent', (e) => e.code);
  const resent = await webhooks.send({ id: 'msg_lost', ...MESSAGE });
  await deliverAgain({ jobs, webhooks }, { messageId: 'msg_lost', endpointId: endpoint.id });
  await until('msg_lost', endpoint.id, 'success');
  again.queueDown = { send: lost, sendAgain: { duplicate: resent.duplicate, deliveries: resent.deliveries.length }, received: arrived().filter((r) => r.id === 'msg_lost') };

  const waited = list[1].startedAt - list[0].startedAt;
  await jobs.stop();
  await pool.end();

  const out = {
    $comment: 'Written by scripts/record-webhooks-demo.mjs. Do not edit: every value is what the modules did.',
    package: '@shipstack-ai/webhooks',
    ref: git(webhooksDir, 'rev-parse', 'HEAD'),
    jobsRef: git(jobsDir, 'rev-parse', 'HEAD'),
    message: MESSAGE,
    runs,
    spellings,
    schedule,
    signing,
    rotation,
    viaJobs,
    receiving,
    again,
  };
  writeFileSync(new URL('src/data/webhooks-demo.json', root), `${JSON.stringify(out, null, 2)}\n`);
  console.log(`recorded ${runs.length} runs at webhooks@${out.ref.slice(0, 7)}, jobs@${out.jobsRef.slice(0, 7)}; the queued retry came after ${waited} ms`);
  for (const s of servers) s.close();
  dns.close();
  process.exit(0);
}
