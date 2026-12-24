// Runs every test against the version with the bug and the version without it, and checks the outcome.
//   DATABASE_URL=postgres://postgres@localhost:5432/postgres node run.ts
// The last two cases create a database per run on that server, and drop it. Without DATABASE_URL they are left out.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

type Version = 'buggy' | 'first-fix' | 'fixed';
interface Run {
  test: string;
  version: Version;
  /** Text that the failure must contain. Leave it out when the test must pass. */
  fails?: string;
}

/** The old test passes on the bug, the better one fails on it, and the better one passes on the fix. */
const three = (fails: string): Run[] => [
  { test: 'old', version: 'buggy' },
  { test: 'better', version: 'buggy', fails },
  { test: 'better', version: 'fixed' },
];
const cases: { folder: string; database?: boolean; runs: Run[] }[] = [
  {
    folder: 'signup',
    runs: [...three('the attacker is in'), { test: 'old', version: 'fixed', fails: 'true !== false|false !== true' }],
  },
  {
    folder: 'plans',
    runs: [
      ...three('there is no limit'),
      { test: 'old', version: 'fixed', fails: 'projects: 3' },
      { test: 'better', version: 'first-fix' },
      { test: 'review-of-fix', version: 'first-fix', fails: 'the paid plan is lost' },
      { test: 'review-of-fix', version: 'fixed' },
    ],
  },
  { folder: 'keys', runs: [...three('Missing expected exception'), { test: 'old', version: 'fixed' }] },
  {
    folder: 'migration',
    database: true,
    runs: [...three('cached plan must not change result type'), { test: 'old', version: 'fixed' }],
  },
  { folder: 'audit', database: true, runs: [...three('still waiting'), { test: 'old', version: 'fixed' }, { test: 'full-pool', version: 'fixed' }] },
];

const here = fileURLToPath(new URL('.', import.meta.url));
const server = process.env.DATABASE_URL;
const admin = server ? new pg.Client({ connectionString: server }) : undefined;
await admin?.connect();

function runTest(folder: string, { test, version }: Run, databaseUrl?: string) {
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    [`--conditions=${version}`, '--disable-warning=ExperimentalWarning', '--test-reporter=tap', '--test', `${folder}/${test}.test.ts`],
    { cwd: here, encoding: 'utf8', env: { ...process.env, DATABASE_URL: databaseUrl ?? '' } },
  );
  return { passed: status === 0, output: stdout + stderr };
}

let wrong = 0;
let count = 0;
try {
  for (const { folder, database, runs } of cases) {
    if (database && !admin) {
      console.log(`\n${folder}: left out, because DATABASE_URL is not set`);
      continue;
    }
    console.log(`\n${folder}`);
    for (const run of runs) {
      const name = `tests_that_expect_bugs_${process.pid}_${++count}`;
      let databaseUrl: string | undefined;
      if (database && admin && server) {
        await admin.query(`create database ${name}`);
        databaseUrl = Object.assign(new URL(server), { pathname: `/${name}` }).href;
      }
      try {
        const { passed, output } = runTest(folder, run, databaseUrl);
        const expected = run.fails === undefined ? passed : !passed && new RegExp(run.fails).test(output);
        const result = passed ? 'passes' : `fails${run.fails && expected ? `: ${output.match(run.fails)![0]}` : ''}`;
        console.log(`  ${`${run.test} test`.padEnd(20)} ${run.version.padEnd(10)} ${result}${expected ? '' : '   <- NOT EXPECTED'}`);
        if (!expected) {
          wrong++;
          console.log(output);
        }
      } finally {
        if (databaseUrl) await admin?.query(`drop database if exists ${name} with (force)`);
      }
    }
  }
} finally {
  await admin?.end();
}
console.log(wrong === 0 ? `\nAll ${count} runs ended as expected.` : `\n${wrong} of ${count} runs did not end as expected.`);
process.exitCode = wrong === 0 ? 0 : 1;
