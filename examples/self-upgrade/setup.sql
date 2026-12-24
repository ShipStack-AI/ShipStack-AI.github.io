-- A plain Postgres made to look like a Supabase project: its roles, auth.uid() and the grants that
-- existing projects give on every new table and function. Plus helpers for the tests. Not Supabase itself.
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
-- Existing Supabase projects grant everything on new tables and functions in public to all three roles.
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;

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

\i flaw.sql
insert into public.profiles (id) select id from auth.users where id::text !~ '^3';
