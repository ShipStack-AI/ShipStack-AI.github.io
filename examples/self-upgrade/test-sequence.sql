-- The separate table, step by step, on a project that keeps running: its webhook and its sign-up trigger
-- write to profiles.plan until they are changed.
\set ON_ERROR_STOP on
\set QUIET on
\set compare `sed 's/;$//' fix-table-compare.sql`
create function public.handle_new_user() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, plan) values (new.id, 'free');
  return new;
end $$;
create trigger on_signup after insert on auth.users for each row execute function public.handle_new_user();
grant select, insert, update, delete on public.profiles to service_role;

\i fix-table-create.sql
select test.expect('rows that differ after the copy', (select count(*)::text from (:compare) d), '0') \g /dev/null
-- The old webhook saves a payment, and somebody signs up.
set role service_role;
update public.profiles set plan = 'pro' where id = '22222222-2222-2222-2222-222222222222';
reset role;
insert into auth.users (id) values ('44444444-4444-4444-4444-444444444444');
select test.expect('the old trigger still works', (select count(*)::text from public.profiles where id::text ~ '^4'), '1') \g /dev/null
select test.expect('the comparison finds the payment only', (select string_agg(left(id::text, 1) || ' ' || old_plan || ' ' || new_plan, ', ') from (:compare) d), '2 pro free') \g /dev/null
begin;
\i fix-table-drop.sql
do $$ begin
  insert into auth.users (id) values ('55555555-5555-5555-5555-555555555555');
  raise exception 'FAILED: sign-up worked';
exception when undefined_column then
  raise notice 'ok: dropping the column before the trigger is changed -> sign-up fails';
end $$;
rollback;

-- Step 2: the trigger and the webhook change.
create or replace function public.handle_new_user() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id) values (new.id);
  return new;
end $$;
set role service_role;
insert into public.billing (user_id, plan) values ('44444444-4444-4444-4444-444444444444', 'pro')
  on conflict (user_id) do update set plan = excluded.plan;
reset role;
\echo the comparison, with one payment missed by the copy and one saved by the new webhook:
\i fix-table-compare.sql
-- Step 3: settle the difference, then drop.
update public.billing set plan = 'pro' where user_id = '22222222-2222-2222-2222-222222222222';
\i fix-table-drop.sql
insert into auth.users (id) values ('55555555-5555-5555-5555-555555555555');
select test.expect('sign-up after the drop', (select count(*)::text from public.profiles where id::text ~ '^5'), '1') \g /dev/null
select test.expect('paid plans after the drop', (select string_agg(left(user_id::text, 1), ' ' order by user_id) from public.billing where plan = 'pro'), '2 4') \g /dev/null
