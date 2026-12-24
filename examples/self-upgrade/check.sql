select c.relname as table_name,
  a.attname as column_name,
  has_column_privilege('authenticated', c.oid, a.attnum, 'update')
    and (not c.relrowsecurity or p.for_update) as can_update,
  has_column_privilege('authenticated', c.oid, a.attnum, 'insert')
    and (not c.relrowsecurity or p.for_insert) as can_insert
from pg_class c
join pg_attribute a on a.attrelid = c.oid
  and a.attnum > 0 and not a.attisdropped
cross join lateral (
  select coalesce(bool_or(polcmd in ('w', '*')), false) as for_update,
         coalesce(bool_or(polcmd in ('a', '*')), false) as for_insert
  from pg_policy
  where polrelid = c.oid and polpermissive
    and exists (
      select from unnest(polroles) as r
      where r = 0 or pg_has_role('authenticated', r, 'usage')
    )
) p
where c.relnamespace = 'public'::regnamespace
  and c.relkind in ('r', 'p', 'v')
  and a.attname ~* ('plan|role|admin|tier|subscr|billing|'
    || 'stripe|paid|premium|credit|quota|status')
order by can_update desc, can_insert desc, 1, 2;
