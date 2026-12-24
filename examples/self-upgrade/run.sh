#!/usr/bin/env bash
# Tests the flaw, the check and both fixes on a plain Postgres. Set PGHOST, PGPORT and PGUSER (a superuser).
# Makes and drops the database self_upgrade_test. The roles anon, authenticated and service_role stay.
set -euo pipefail
cd "$(dirname "$0")"
db=self_upgrade_test
for test in flaw table columns; do
  dropdb --if-exists "$db" 2>/dev/null
  createdb "$db"
  psql -qX -d "$db" -f setup.sql
  echo "== $test"
  psql -qX -d "$db" -P footer=off -f "test-$test.sql" 2>&1 | sed -E 's/^psql:.*NOTICE:  //; s/^NOTICE:  //'
done
dropdb "$db"
