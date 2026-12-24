begin;
revoke insert, update on public.profiles from public, anon, authenticated;
grant insert (id, display_name) on public.profiles to authenticated;
grant update (display_name) on public.profiles to authenticated;
commit;
