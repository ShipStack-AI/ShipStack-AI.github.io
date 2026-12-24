begin;

create table public.billing (
  user_id uuid primary key references auth.users on delete cascade,
  plan text not null default 'free'
);

alter table public.billing enable row level security;
revoke all on public.billing from anon, authenticated;
grant select on public.billing to authenticated;
grant select, insert, update, delete on public.billing to service_role;

create policy "Users read their own billing" on public.billing
  for select to authenticated using ((select auth.uid()) = user_id);

insert into public.billing (user_id, plan)
  select id, plan from public.profiles;

alter table public.profiles drop column plan;

commit;
