BEGIN;

DO $$
DECLARE
  app_table record;
  delete_table text;
  sequence_name text;
  role_name text;
  runtime_role record;
  client_roles text[] := ARRAY['anon', 'authenticated', 'service_role'];
BEGIN
  SELECT rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls, rolcanlogin, rolinherit
    INTO runtime_role
    FROM pg_roles
    WHERE rolname = 'kite_runtime';

  IF NOT FOUND OR runtime_role.rolsuper OR runtime_role.rolcreatedb
      OR runtime_role.rolcreaterole OR runtime_role.rolreplication
      OR runtime_role.rolbypassrls OR NOT runtime_role.rolcanlogin
      OR runtime_role.rolinherit THEN
    RAISE EXCEPTION 'Provision the restricted kite_runtime role before applying this migration';
  END IF;

  REVOKE CREATE ON SCHEMA public FROM PUBLIC;
  GRANT USAGE ON SCHEMA public TO kite_runtime;
  REVOKE CREATE ON SCHEMA public FROM kite_runtime;
  FOREACH role_name IN ARRAY client_roles LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
      EXECUTE format('REVOKE CREATE ON SCHEMA public FROM %I', role_name);
    END IF;
  END LOOP;

  FOR app_table IN
    SELECT * FROM (VALUES
      ('activity', 'SELECT, INSERT'),
      ('auth_sessions', 'SELECT, INSERT, UPDATE, DELETE'),
      ('lesson_progress', 'SELECT, INSERT, UPDATE'),
      ('lessons', 'SELECT'),
      ('mobile_money_payments', 'SELECT, INSERT, UPDATE'),
      ('notifications', 'SELECT, INSERT, UPDATE, DELETE'),
      ('password_resets', 'SELECT, INSERT, UPDATE, DELETE'),
      ('payment_attempts', 'SELECT, INSERT, UPDATE'),
      ('payment_provider_configurations', 'SELECT'),
      ('payment_status_history', 'SELECT, INSERT'),
      ('payment_transactions', 'SELECT, INSERT, UPDATE'),
      ('playground_errors', 'SELECT, INSERT, UPDATE'),
      ('quiz_attempts', 'SELECT, INSERT'),
      ('quiz_results', 'SELECT, INSERT, UPDATE'),
      ('revoked_tokens', 'SELECT, INSERT, DELETE'),
      ('subscription_plans', 'SELECT'),
      ('subscription_registrations', 'SELECT, INSERT, UPDATE'),
      ('subscriptions', 'SELECT, INSERT, UPDATE'),
      ('users', 'SELECT, INSERT, UPDATE')
    ) AS permissions(table_name, operations)
  LOOP
    EXECUTE format('ALTER TABLE public.%I DISABLE ROW LEVEL SECURITY', app_table.table_name);
    EXECUTE format('REVOKE ALL PRIVILEGES ON TABLE public.%I FROM PUBLIC', app_table.table_name);
    FOREACH role_name IN ARRAY client_roles LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
        EXECUTE format('REVOKE ALL PRIVILEGES ON TABLE public.%I FROM %I',
          app_table.table_name, role_name);
      END IF;
    END LOOP;
    EXECUTE format('GRANT %s ON TABLE public.%I TO kite_runtime',
      app_table.operations, app_table.table_name);
  END LOOP;

  ALTER TABLE public.account_deletions DISABLE ROW LEVEL SECURITY;
  REVOKE ALL PRIVILEGES ON TABLE public.account_deletions FROM PUBLIC;
  FOREACH role_name IN ARRAY client_roles LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
      EXECUTE format('REVOKE ALL PRIVILEGES ON TABLE public.account_deletions FROM %I', role_name);
    END IF;
  END LOOP;
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.account_deletions TO kite_runtime;

  FOREACH delete_table IN ARRAY ARRAY[
    'activity', 'lesson_progress', 'mobile_money_payments', 'payment_attempts',
    'payment_status_history', 'payment_transactions', 'playground_errors',
    'quiz_attempts', 'quiz_results', 'subscription_registrations', 'subscriptions', 'users'
  ] LOOP
    EXECUTE format('GRANT DELETE ON TABLE public.%I TO kite_runtime', delete_table);
  END LOOP;

  FOR sequence_name IN
    SELECT sequence.relname
    FROM pg_class AS sequence
    JOIN pg_namespace AS schema ON schema.oid = sequence.relnamespace
    WHERE sequence.relkind = 'S' AND schema.nspname = 'public'
  LOOP
    EXECUTE format('REVOKE ALL PRIVILEGES ON SEQUENCE public.%I FROM PUBLIC', sequence_name);
    FOREACH role_name IN ARRAY client_roles LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
        EXECUTE format('REVOKE ALL PRIVILEGES ON SEQUENCE public.%I FROM %I',
          sequence_name, role_name);
      END IF;
    END LOOP;
    EXECUTE format('GRANT USAGE, SELECT ON SEQUENCE public.%I TO kite_runtime', sequence_name);
  END LOOP;
END;
$$;

ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO kite_runtime;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO kite_runtime;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM PUBLIC;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM PUBLIC;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
DO $$
DECLARE
  role_name text;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM %I', role_name);
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM %I', role_name);
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM %I', role_name);
    END IF;
  END LOOP;
END;
$$;

COMMIT;
