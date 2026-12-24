\set ON_ERROR_STOP on
\set QUIET on
select :'defaults' = 'old' as is_old \gset
\i fix-table-create.sql
\i fix-table-drop.sql
\set functions `sed 's/;$//' functions.sql`
\set edit 'update public.billing set plan = ''pro'' where user_id = auth.uid()'
\set add 'insert into public.billing (user_id, plan) values (auth.uid(), ''pro'')'
\set upsert 'insert into public.billing (user_id, plan) values (auth.uid(), ''pro'') on conflict (user_id) do update set plan = excluded.plan'
\set third '33333333-3333-3333-3333-333333333333'
begin;
select test.expect('user reads own billing', test.as_user('select * from public.billing'), '1 row(s)') \g /dev/null
select test.expect('user updates billing', test.as_user(:'edit'), 'refused') \g /dev/null
select test.expect('new user inserts own billing', test.as_user(:'add', :'third'), 'refused') \g /dev/null
select test.expect('user upserts billing', test.as_user(:'upsert'), 'refused') \g /dev/null
select test.expect('user deletes billing', test.as_user('delete from public.billing'), 'refused') \g /dev/null
select test.expect('user still edits display_name', test.as_user($$update public.profiles set display_name = 'Ana' where id = auth.uid()$$), '1 row(s)') \g /dev/null
select test.expect('new user without a row reads billing', test.as_user('select * from public.billing', :'third'), '0 row(s)') \g /dev/null
set local role service_role;
insert into public.billing (user_id, plan)
  values ('22222222-2222-2222-2222-222222222222', 'pro'), (:'third', 'pro')
  on conflict (user_id) do update set plan = excluded.plan;
reset role;
select test.expect('the server upserts a plan, with and without a row', (select string_agg(plan, ' ') from public.billing where user_id::text ~ '^[23]'), 'pro pro') \g /dev/null
\echo the check:
\i check.sql
rollback;
begin;
grant all on all tables in schema public to anon, authenticated, service_role;
select test.expect('after a later grant all, user updates billing', test.as_user(:'edit'), '0 row(s)') \g /dev/null
select test.expect('after a later grant all, new user inserts billing', test.as_user(:'add', :'third'), 'refused') \g /dev/null
alter table public.billing disable row level security;
select test.expect('with grant all and no RLS, user updates billing', test.as_user(:'edit'), '1 row(s)') \g /dev/null
rollback;
begin;
create view public.account as select * from public.billing;
\if :is_old
\else
  select test.expect('through a view that nobody granted', test.as_user($$update public.account set plan = 'pro'$$), 'refused') \g /dev/null
\endif
grant select, update on public.account to authenticated;
select test.expect('through a view, user updates billing of everyone', test.as_user($$update public.account set plan = 'pro'$$), '2 row(s)') \g /dev/null
\echo the check, with a view:
\i check.sql
rollback;
begin;
create view public.account with (security_invoker = true) as select * from public.billing;
grant select, update on public.account to authenticated;
select test.expect('through a security_invoker view', test.as_user($$update public.account set plan = 'pro'$$), 'refused') \g /dev/null
rollback;
begin;
create function public.set_plan(p text) returns void language sql security definer set search_path = '' as
  $$ update public.billing set plan = p where user_id = auth.uid() $$;
select test.as_user($$select public.set_plan('pro')$$) \g /dev/null
select test.expect('through a security definer function, plan is', (select plan from public.billing where user_id::text ~ '^1'), 'pro') \g /dev/null
\echo the function list:
\i functions.sql
rollback;
begin;
create function public.handle_new_user() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.billing (user_id, plan) values (new.id, coalesce(new.raw_user_meta_data ->> 'plan', 'free'));
  return new;
end $$;
revoke execute on function public.handle_new_user() from public;
create schema app;
create function app.for_anon() returns void language sql security definer as 'select';
revoke execute on function app.for_anon() from public;
grant execute on function app.for_anon() to anon;
create function app.for_server() returns void language sql security definer as 'select';
revoke execute on function app.for_server() from public;
create function auth.internal() returns void language sql security definer as 'select';
create trigger on_signup after insert on auth.users for each row execute function public.handle_new_user();
insert into auth.users values ('44444444-4444-4444-4444-444444444444', '{"plan": "pro"}');
select test.expect('sign-up trigger that copies user metadata, plan is', (select plan from public.billing where user_id::text ~ '^4'), 'pro') \g /dev/null
select test.expect('the function list finds the closed trigger and the one for anon',
  (select string_agg(function_name::text, ' ' order by function_name::text) from (:functions) f), 'app.for_anon() handle_new_user()') \g /dev/null
rollback;
