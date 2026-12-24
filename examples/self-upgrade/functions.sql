select p.oid::regprocedure as function_name
from pg_proc p
where p.prosecdef
  and p.pronamespace::regnamespace::text not in (
    'auth', 'storage', 'extensions', 'graphql',
    'vault', 'pgbouncer', 'realtime'
  )
  and (
    p.prorettype = 'trigger'::regtype
    or has_function_privilege('authenticated', p.oid, 'execute')
    or has_function_privilege('anon', p.oid, 'execute')
  );
