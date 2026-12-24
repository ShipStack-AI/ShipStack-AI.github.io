-- A plain Postgres made to look like a Supabase project: its roles, auth.uid() and the grants that
-- existing projects gave to every new table. Plus helpers for the tests. Not Supabase itself.
-- Needs -v defaults=<name>, for the automatic grants on new tables that Supabase changed in 2026:
--   old      the tables of the project and the fix get them
--   changed  an existing project: profiles got them, tables made later do not
--   new      a new project: no table gets them, and profiles is granted by hand as Supabase's guide shows
\set ON_ERROR_STOP on
\set QUIET on
\pset footer off
set client_min_messages = notice;

do $$ declare r text; begin
  foreach r in array array['anon', 'authenticated', 'service_role'] loop
    if not exists (select from pg_roles where rolname = r) then execute format('create role %I nologin', r); end if;
  end loop;
  alter role service_role bypassrls;
end $$;
create schema auth;
create table auth.users (id uuid primary key, raw_user_meta_data jsonb not null default '{}');
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claims', true)::jsonb ->> 'sub', '')::uuid
$$;
grant usage on schema public, auth to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;

-- Runs a statement as a signed-in user. Says 'refused', or how many rows it changed.
create schema test;
create function test.as_user(statement text, who text default '11111111-1111-1111-1111-111111111111') returns text
language plpgsql as $$
declare n int;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', who)::text, true);
  begin
    set local role authenticated;
    execute statement;
    get diagnostics n = row_count;
    reset role;
    return n || ' row(s)';
  exception when insufficient_privilege then
    reset role;
    return 'refused';
  end;
end $$;
create function test.expect(what text, got text, want text) returns void language plpgsql as $$
begin
  if got is distinct from want then raise exception 'FAILED: % (got %, wanted %)', what, got, want; end if;
  raise notice 'ok: % -> %', what, got;
end $$;
create function test.plan_after(statement text) returns text language plpgsql as $$
declare n text; p text;
begin
  n := test.as_user(statement);
  select plan into p from public.profiles where id = '11111111-1111-1111-1111-111111111111';
  return n || ', plan ' || coalesce(p, 'none');
end $$;

insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222'), ('33333333-3333-3333-3333-333333333333');

select :'defaults' = 'old' as is_old, :'defaults' = 'new' as is_new \gset
create procedure test.stop_automatic_grants() language sql as $$
  alter default privileges in schema public revoke select, insert, update, delete on tables from anon, authenticated, service_role;
$$;
\if :is_new
  call test.stop_automatic_grants();
\endif
\i flaw.sql
\if :is_new
  begin;
  insert into public.profiles (id) values ('11111111-1111-1111-1111-111111111111');
  select test.expect('without any grant, user edits own plan', test.as_user('update public.profiles set plan = ''pro'''), 'refused') \g /dev/null
  rollback;
  grant select, insert, update, delete on public.profiles to authenticated, service_role;
\endif
\if :is_old
\else
  call test.stop_automatic_grants();
\endif
insert into public.profiles (id) select id from auth.users where id::text !~ '^3';
