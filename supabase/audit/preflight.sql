-- Read-only. Run in the Supabase SQL Editor of the LIVE project. Returns one JSON document.
select jsonb_pretty(jsonb_build_object(
  'columns', (select jsonb_agg(jsonb_build_object('table', table_name, 'column', column_name, 'type', data_type,
      'nullable', is_nullable, 'default', column_default) order by table_name, ordinal_position)
    from information_schema.columns where table_schema = 'public'),
  'rls', (select jsonb_object_agg(relname, relrowsecurity) from pg_class
    where relnamespace = 'public'::regnamespace and relkind = 'r'),
  'policies', (select jsonb_agg(to_jsonb(p)) from pg_policies p where schemaname = 'public'),
  'client_grants', (select jsonb_agg(jsonb_build_object('table', table_name, 'role', grantee, 'privilege', privilege_type))
    from information_schema.role_table_grants where table_schema = 'public' and grantee in ('anon', 'authenticated')),
  'functions', (select jsonb_agg(jsonb_build_object('name', proname, 'security_definer', prosecdef,
      'args', pg_get_function_identity_arguments(oid)))
    from pg_proc where pronamespace = 'public'::regnamespace),
  'name_collisions', jsonb_build_object('dashboard_admins', to_regclass('public.dashboard_admins'),
    'dashboard_audit_log', to_regclass('public.dashboard_audit_log'))
)) as audit;
