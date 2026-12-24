# Tests that expect bugs

The code from the note [about five defects that passing tests missed](https://shipstack-ai.github.io/notes/tests-that-expect-bugs/). These are small new examples that show how each defect works. They are not the code of our modules, and not code to copy into an app.

| Folder | The bug | The old test |
| --- | --- | --- |
| `signup` | Whoever signs up first gets the account | expects the bug |
| `plans` | An unknown price removes the limit | expects the bug |
| `keys` | A test key can create a permanent live key | does not try it |
| `migration` | A new column breaks a prepared statement on an open connection | does not try it |
| `audit` | A write waits for its own caller's transaction | does not try it |

Each folder has `buggy.ts`, `fixed.ts`, `old.test.ts` and `better.test.ts`. `plans` also has `first-fix.ts`, a fix that passes the better test and is still wrong, and the test that shows it. `audit` also has a test in which open transactions use every connection of the pool.

```sh
pnpm install
DATABASE_URL=postgres://postgres@localhost:5432/postgres node run.ts
```

`run.ts` checks that the old test passes on the bug, that the better test fails on it for the right reason, and that the better test passes on the fix. It also runs the old test on the fix: the two that expect the bug fail there. The last two cases need a Postgres server on which you may create databases. Without `DATABASE_URL`, only the first three run.

To run one test yourself, choose the version with a condition:

```sh
node --conditions=buggy --test signup/better.test.ts
node --conditions=fixed --test signup/better.test.ts
```

It needs Node 22.18 or newer, which runs TypeScript files directly. Last run on Node 22.24 and Postgres 16.16.
