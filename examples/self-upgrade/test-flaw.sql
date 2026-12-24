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
\set check `sed 's/;$//' check.sql`
\set check_anon `sed 's/;$//; s/authenticated/anon/g' check.sql`
begin;
select test.expect('the check for anon, with no policy for anon', (select bool_or(can_update)::text from (:check_anon) c), 'false') \g /dev/null
grant update on public.profiles to anon;
create policy "Everyone updates" on public.profiles for update using (true);
select test.expect('the check for anon, with a policy for everyone', (select bool_or(can_update)::text from (:check_anon) c), 'true') \g /dev/null
rollback;
begin;
create policy "Never" on public.profiles as restrictive for update using (false);
select test.expect('with a restrictive policy, user edits own plan', test.plan_after(:'attack'), '0 row(s), plan free') \g /dev/null
select test.expect('the check still says', (select bool_or(can_update)::text from (:check) c), 'true') \g /dev/null
rollback;
