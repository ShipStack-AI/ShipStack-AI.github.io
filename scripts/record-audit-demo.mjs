// Runs the real audit-log module against Postgres and saves what it returned to
// src/data/audit-demo.json. The /audit-log page only shows values from that file.
//
//   DATABASE_URL=postgres://… node scripts/record-audit-demo.mjs <audit-log checkout>
//
// The checkout needs `pnpm install && pnpm build`. Use an empty database: the script drops and
// recreates the schemas `demo_plain`, `demo_keyed` and `demo_tx`. Ids and clock are fixed, so the
// same commit gives the same hashes. Only the tenant "acme" exists, and it is made up.
import { execFileSync } from 'node:child_process';
import { copyFileSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [checkout] = process.argv.slice(2);
const url = process.env.DATABASE_URL;
if (!checkout || !url) throw new Error('usage: DATABASE_URL=… node scripts/record-audit-demo.mjs <audit-log checkout>');
const dir = resolve(checkout);
const root = new URL('..', import.meta.url);
const git = (...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8' }).trim();
if (git('status', '--porcelain')) throw new Error('the audit-log checkout has local changes');

const load = (file) => import(pathToFileURL(join(dir, 'dist', file)).href);
const { createAuditLog } = await load('index.js');
const { postgresStore } = await load('stores/postgres.js');
const { createHasher, entryInput, sha256Hex, GENESIS_HASH } = await load('chain.js');
const { Pool } = createRequire(join(dir, 'package.json'))('pg');
const migration = readFileSync(join(dir, 'migrations/0001_init.sql'), 'utf8');

const T = 'acme';
const ENTRIES = 'shipstack_audit_log_entries';
const HEADS = 'shipstack_audit_log_heads';
const CHECKPOINTS = 'shipstack_audit_log_checkpoints';
const KEYS = [{ id: 'k1', secret: 'k'.repeat(32) }]; // a public demo key, not a secret

const events = [
  ['2026-12-21T09:14:02.118Z', 'members.member.invited', 'user_ana', 'member', 'user_sam', { role: 'support' }],
  ['2026-12-21T15:40:27.903Z', 'billing.plan.changed', 'user_ana', 'plan', 'team', { from: 'starter', to: 'team' }],
  ['2026-12-22T10:05:51.440Z', 'invoices.refund.approved', 'user_sam', 'refund', 'rf_81', { amount: 4800, currency: 'EUR' }],
  ['2026-12-22T10:09:13.027Z', 'exports.customers.created', 'user_sam', 'export', 'ex_12', { rows: 1204 }],
  ['2026-12-23T08:31:40.655Z', 'members.member.removed', 'user_ana', 'member', 'user_sam', {}],
];
const NOW = new Date('2026-12-23T12:00:00.000Z');

async function openSchema(name) {
  const admin = new Pool({ connectionString: url });
  await admin.query(`DROP SCHEMA IF EXISTS ${name} CASCADE`);
  await admin.query(`CREATE SCHEMA ${name}`);
  await admin.end();
  const pool = new Pool({ connectionString: url, options: `-c search_path=${name}` });
  await pool.query(migration);
  return pool;
}

const rowsOf = async (client) =>
  (await client.query(
    `SELECT seq::int, type, actor_id AS actor, data::text AS data, key_id AS key, prev_hash, hash
     FROM ${ENTRIES} WHERE tenant_id = $1 ORDER BY seq`, [T])).rows;

const EDIT = `UPDATE ${ENTRIES}\nSET data = '{"amount":480,"currency":"EUR"}'\nWHERE tenant_id = 'acme' AND seq = 3`;
const DELETE = `DELETE FROM ${ENTRIES}\nWHERE tenant_id = 'acme' AND seq = 3`;
const CUT = `DELETE FROM ${ENTRIES}\nWHERE tenant_id = 'acme' AND seq > 3`;
const PRUNE = `DELETE FROM ${ENTRIES}\nWHERE tenant_id = 'acme' AND seq <= 2`;
const DISABLE = `ALTER TABLE ${ENTRIES} DISABLE TRIGGER USER`;

const attacks = {
  edit: async (client) => { await client.query(EDIT); return [EDIT]; },
  delete: async (client) => { await client.query(DELETE); return [DELETE]; },
  // Everything somebody without the HMAC key can do: edit, then rebuild hashes as a plain chain.
  rewrite: async (client, stored) => {
    await client.query(EDIT);
    let prevHash = stored[1].hash;
    for (const entry of stored.slice(2)) {
      const { keyId: _, hash: __, ...rest } = entry;
      const forged = { ...rest, prevHash, ...(entry.seq === 3 ? { data: { amount: 480, currency: 'EUR' } } : {}) };
      const hash = await sha256Hex(entryInput(forged));
      await client.query(
        `UPDATE ${ENTRIES} SET key_id = '', prev_hash = $1, hash = $2 WHERE tenant_id = $3 AND seq = $4`,
        [prevHash, hash, T, entry.seq]);
      prevHash = hash;
    }
    await client.query(`ALTER TABLE ${HEADS} DISABLE TRIGGER USER`);
    await client.query(`UPDATE ${HEADS} SET hash = $1 WHERE tenant_id = $2`, [prevHash, T]);
    return [EDIT];
  },
  truncate: async (client, stored) => {
    await client.query(CUT);
    await client.query(`ALTER TABLE ${HEADS} DISABLE TRIGGER USER`);
    await client.query(`UPDATE ${HEADS} SET seq = 3, hash = $1 WHERE tenant_id = $2`, [stored[2].hash, T]);
    return [CUT];
  },
  // Remove the oldest entries and pretend a purge did it. Without the key, only a plain record can be forged.
  prune: async (client, stored) => {
    const forged = await createHasher([]).sealCheckpoint({ tenant: T, seq: 2, hash: stored[1].hash, createdAt: NOW });
    await client.query(
      `INSERT INTO ${CHECKPOINTS} (tenant_id, seq, hash, created_at, key_id, signature) VALUES ($1, 2, $2, $3, '', $4)`,
      [T, forged.hash, NOW.toISOString(), forged.signature]);
    await client.query(PRUNE);
    return [PRUNE];
  },
};

const chains = {};
const runs = [];
let refused;
let operate;

for (const mode of ['plain', 'keyed']) {
  const pool = await openSchema(`demo_${mode}`);
  const keys = mode === 'keyed' ? KEYS : [];
  let clock = NOW;
  const now = () => clock;
  const audit = createAuditLog({ store: postgresStore({ client: pool }), keys, now });
  for (const [i, [at, type, actor, subjectType, subjectId, data]] of events.entries()) {
    clock = new Date(at);
    await audit.record({
      tenantId: T, id: `evt_${i + 1}`, type, data,
      actor: { type: 'user', id: actor }, subject: { type: subjectType, id: subjectId },
    });
  }
  clock = NOW;
  const clean = await audit.verify({ tenantId: T });
  if (!clean.ok || clean.checked !== events.length) throw new Error('the untouched chain must verify');
  const anchor = clean.head;
  const stored = await postgresStore({ client: pool }).list(T, { order: 'asc', limit: 10 });
  // What verify() computes for entry 3 once its amount is changed.
  const { hash: recomputed } = await createHasher(keys).sealEntry({ ...stored[2], data: { amount: 480, currency: 'EUR' } });
  chains[mode] = { genesis: GENESIS_HASH, rows: await rowsOf(pool), clean, recomputed };

  // With the triggers in place the first statement of every attack is refused.
  refused = {};
  for (const [attack, sql] of [['edit', EDIT], ['delete', DELETE], ['rewrite', EDIT], ['truncate', CUT], ['prune', PRUNE]]) {
    const refusal = await pool.query(sql).then(() => null, (e) => ({ code: e.code, message: e.message }));
    if (!refusal) throw new Error(`the trigger should refuse: ${sql}`);
    refused[attack] = refusal;
  }

  for (const [attack, run] of Object.entries(attacks)) {
    // Tamper as the table owner inside a transaction, verify through it, then roll back.
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(DISABLE);
      const sql = await run(client, stored);
      const rows = await rowsOf(client);
      const inside = createAuditLog({ store: postgresStore({ client }), keys, now });
      for (const anchored of [false, true]) {
        const result = await inside.verify({ tenantId: T, ...(anchored ? { anchor } : {}) });
        runs.push({ attack, mode, anchored, sql: [DISABLE, ...sql], rows, result });
      }
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
  }

  if (mode === 'plain') {
    // Each `code` below is the text on the page and the text that is executed.
    const AsyncFunction = (async () => {}).constructor;
    const exec = (code) => new AsyncFunction('audit', `return ${code}`)(audit);
    const query = "await audit.query({ tenantId: 'acme', type: 'members.*' })";
    const queried = await exec(query);
    const exportCode = "for await (const line of audit.export({ tenantId: 'acme', actorId: 'user_sam' }))\n  out.write(line)";
    let exported = '';
    await new AsyncFunction('audit', 'out', exportCode)(audit, { write: (l) => { exported += l; } });
    const record = "await audit.record({\n  tenantId: 'acme',\n  type: 'integrations.crm.connected',\n  data: { region: 'eu', apiKey: 'crm-93b1', note: 'sent as Bearer 6f1d0c2e9ab84475' },\n})";
    const purge = "await audit.purge({ tenantId: 'acme', before: new Date('2026-12-22') })";
    const verify = "await audit.verify({ tenantId: 'acme' })";
    const purged = await exec(purge);
    const afterPurge = await exec(verify);
    // An anchor from before the purge, which now lies behind the checkpoint.
    const oldAnchor = await audit.verify({ tenantId: T, anchor: { seq: 1, hash: stored[0].hash } });
    const redacted = await exec(record);
    operate = {
      query: { code: query, entries: queried.entries.map((e) => ({ seq: e.seq, type: e.type, actor: e.actor.id })) },
      jsonl: { code: exportCode, lines: exported.trimEnd().split('\n').map((l) => JSON.parse(l)) },
      purge: { code: purge, result: purged, verifyCode: verify, verify: afterPurge, oldAnchor },
      redact: { code: record, stored: redacted.data },
    };
  }
  await pool.end();
}

// The transaction example is the file shown on the page, run from inside the checkout so that
// `@shipstack-ai/audit-log` resolves to it.
const sample = 'examples/audit-log/approve-refund.ts';
const copy = join(dir, `approve-refund-${process.pid}.ts`);
const transaction = { path: sample, code: readFileSync(new URL(sample, root), 'utf8'), runs: [] };
{
  const pool = await openSchema('demo_tx');
  await pool.query(`CREATE TABLE users (id text PRIMARY KEY);
    CREATE TABLE refunds (tenant_id text, id text, status text NOT NULL,
      approved_by text REFERENCES users DEFERRABLE INITIALLY DEFERRED, PRIMARY KEY (tenant_id, id));
    INSERT INTO users VALUES ('user_sam');
    INSERT INTO refunds VALUES ('acme', 'rf_81', 'pending'), ('acme', 'rf_82', 'pending')`);
  copyFileSync(new URL(sample, root), copy);
  try {
    const { approveRefund } = await import(pathToFileURL(copy).href);
    // The foreign key is checked at COMMIT, so the unknown user fails after the entry was written.
    for (const [refundId, userId] of [['rf_81', 'user_sam'], ['rf_82', 'user_gone']]) {
      const error = await approveRefund(pool, KEYS, { tenantId: T, refundId, userId }).then(() => null, (e) => e.message);
      const { rows: [refund] } = await pool.query('SELECT status FROM refunds WHERE id = $1', [refundId]);
      const { rows: [{ n }] } = await pool.query(`SELECT count(*)::int AS n FROM ${ENTRIES} WHERE subject_id = $1`, [refundId]);
      transaction.runs.push({ refundId, userId, error, status: refund.status, entries: n });
    }
  } finally {
    rmSync(copy, { force: true });
    await pool.end();
  }
}

const out = {
  $comment: 'Written by scripts/record-audit-demo.mjs. Do not edit: every value is what the module returned.',
  package: '@shipstack-ai/audit-log', ref: git('rev-parse', 'HEAD'), tenant: T, refused, chains, runs, transaction, operate,
};
writeFileSync(new URL('src/data/audit-demo.json', root), `${JSON.stringify(out, null, 2)}\n`);
console.log(`recorded ${runs.length} runs at ${out.ref.slice(0, 7)}`);
for (const r of runs) console.log(r.attack.padEnd(9), r.mode.padEnd(6), r.anchored ? 'anchor' : '      ', JSON.stringify(r.result));
