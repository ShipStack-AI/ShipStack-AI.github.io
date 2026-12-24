#!/usr/bin/env bash
# Tests the flaw, the check and both fixes on a plain Postgres. Set PGHOST, PGPORT and PGUSER (a superuser).
# Makes and drops the database self_upgrade_test. The roles anon, authenticated and service_role stay.
set -euo pipefail
cd "$(dirname "$0")"
db=self_upgrade_test
clean() { sed -E 's/^psql:.*NOTICE:  //; s/^NOTICE:  //'; }
for defaults in old changed new; do
for test in flaw table sequence columns; do
  dropdb --if-exists "$db" 2>/dev/null
  createdb "$db"
  psql -qX -d "$db" -v defaults="$defaults" -f setup.sql 2>&1 | clean
  echo "== $test, $defaults defaults"
  psql -qX -d "$db" -P footer=off -v defaults="$defaults" -f "test-$test.sql" 2>&1 | clean
done
done
dropdb "$db"
