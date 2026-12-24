\set ON_ERROR_STOP on
\set QUIET on
\set attack `cat attack.sql`
\set add 'insert into public.profiles (id, plan) values (auth.uid(), ''pro'')'
\set third '33333333-3333-3333-3333-333333333333'
create policy "Users create their own profile" on public.profiles
  for insert to authenticated with check ((select auth.uid()) = id);
begin;
revoke update on public.profiles from authenticated;
grant update (display_name) on public.profiles to authenticated;
select test.expect('if only update is fixed, new user inserts plan pro', test.as_user(:'add', :'third'), '1 row(s)') \g /dev/null
rollback;
grant update on public.profiles to public;
\i fix-columns.sql
begin;
select test.expect('user edits own plan', test.plan_after(:'attack'), 'refused, plan free') \g /dev/null
select test.expect('new user inserts plan pro', test.as_user(:'add', :'third'), 'refused') \g /dev/null
select test.expect('new user inserts a profile', test.as_user($$insert into public.profiles (id, display_name) values (auth.uid(), 'Cy')$$, :'third'), '1 row(s)') \g /dev/null
select test.expect('user edits display_name', test.as_user($$update public.profiles set display_name = 'Ana' where id = auth.uid()$$), '1 row(s)') \g /dev/null
select test.expect('user upserts plan', test.as_user($$insert into public.profiles (id, plan) values (auth.uid(), 'pro') on conflict (id) do update set plan = excluded.plan$$), 'refused') \g /dev/null
select test.expect('upsert that sets only display_name', test.as_user($$insert into public.profiles (id, display_name) values (auth.uid(), 'Ana') on conflict (id) do update set display_name = excluded.display_name$$), '1 row(s)') \g /dev/null
select test.expect('harmless upsert that also sets id', test.as_user($$insert into public.profiles (id, display_name) values (auth.uid(), 'Ana') on conflict (id) do update set id = excluded.id, display_name = excluded.display_name$$), 'refused') \g /dev/null
alter table public.profiles add column is_admin boolean not null default false, add column bio text;
select test.expect('a sensitive column added later', test.as_user('update public.profiles set is_admin = true where id = auth.uid()'), 'refused') \g /dev/null
select test.expect('a harmless column added later', test.as_user($$update public.profiles set bio = 'hi' where id = auth.uid()$$), 'refused') \g /dev/null
\echo the check:
\i check.sql
rollback;
begin;
grant all on all tables in schema public to anon, authenticated, service_role;
select test.expect('after a later grant all, user edits own plan', test.plan_after(:'attack'), '1 row(s), plan pro') \g /dev/null
rollback;
begin;
create view public.account as select * from public.profiles;
grant select, update on public.account to authenticated;
select test.expect('through a view, user updates everyone', test.as_user($$update public.account set plan = 'pro'$$), '2 row(s)') \g /dev/null
rollback;
begin;
create function public.set_plan(p text) returns void language sql security definer set search_path = '' as
  $$ update public.profiles set plan = p where id = auth.uid() $$;
select test.expect('through a security definer function', test.plan_after($$select public.set_plan('pro')$$), '1 row(s), plan pro') \g /dev/null
rollback;
begin;
grant update on public.profiles to public;
select test.expect('with a later grant to PUBLIC, user edits own plan', test.plan_after(:'attack'), '1 row(s), plan pro') \g /dev/null
rollback;
