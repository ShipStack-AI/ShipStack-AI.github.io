select p.oid::regprocedure as function_name
from pg_proc p
where p.pronamespace = 'public'::regnamespace
  and p.prosecdef
  and has_function_privilege('authenticated', p.oid, 'execute');
