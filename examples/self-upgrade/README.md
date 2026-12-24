# Self-upgrade test

The SQL from the note [about users who can edit their own plan, role or billing](https://shipstack-ai.github.io/notes/supabase-self-upgrade/), and the tests behind it.

- `flaw.sql`, `attack.sql`: the mistake, and the request that uses it
- `check.sql`, `functions.sql`: read-only queries for your own project
- `fix-table-create.sql`, `fix-table-compare.sql`, `fix-table-drop.sql`: the first fix, in steps
- `fix-columns.sql`: the second fix
- `run.sh`: runs all of it on a plain Postgres, including the ways the fixes fail, with the automatic grants that Supabase gave before 30 May 2026, without them, and for a project that changed over

The note imports these files, so the SQL it shows is the SQL that `run.sh` runs.

```sh
PGHOST=localhost PGUSER=postgres ./run.sh
```

It needs a superuser on a server that you can throw away. It makes and drops the database `self_upgrade_test`, and leaves the roles `anon`, `authenticated` and `service_role` behind. Last run on Postgres 16.16. `setup.sql` imitates Supabase's roles, grants and `auth.uid()`; this is not a hosted Supabase project.
