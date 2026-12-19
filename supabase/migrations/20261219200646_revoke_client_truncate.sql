-- Keep application roles from clearing entire tables outside RLS.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE TRUNCATE ON TABLES FROM anon, authenticated;

DO $fix$
DECLARE
  target record;
BEGIN
  FOR target IN
    SELECT relname FROM pg_class
    WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r', 'p')
      AND (has_table_privilege('anon', oid, 'TRUNCATE')
        OR has_table_privilege('authenticated', oid, 'TRUNCATE'))
    ORDER BY relname
  LOOP
    EXECUTE format('REVOKE TRUNCATE ON TABLE public.%I FROM anon, authenticated', target.relname);
  END LOOP;

  IF EXISTS (
    SELECT FROM pg_class
    WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r', 'p')
      AND (has_table_privilege('anon', oid, 'TRUNCATE')
        OR has_table_privilege('authenticated', oid, 'TRUNCATE'))
  ) THEN
    RAISE EXCEPTION 'Client TRUNCATE privileges remain';
  END IF;
END
$fix$;
