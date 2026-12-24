\set ON_ERROR_STOP on
\set QUIET on
\set attack `cat attack.sql`
begin;
select test.expect('user edits own plan', test.plan_after(:'attack'), '1 row(s), plan pro') \g /dev/null
select test.expect('user edits the plan of somebody else', test.as_user($$update public.profiles set plan = 'pro' where id = '22222222-2222-2222-2222-222222222222'$$), '0 row(s)') \g /dev/null
rollback;
begin;
revoke update (plan) on public.profiles from authenticated;
select test.expect('after revoking only the column, user edits own plan', test.plan_after(:'attack'), '1 row(s), plan pro') \g /dev/null
rollback;
begin;
alter table public.profiles add column is_admin boolean not null default false;
select test.expect('a column added later is open too', test.as_user('update public.profiles set is_admin = true where id = auth.uid()'), '1 row(s)') \g /dev/null
rollback;
\echo the check, in a read-only transaction:
begin transaction read only;
\i check.sql
rollback;
