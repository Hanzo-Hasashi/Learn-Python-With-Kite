BEGIN;

CREATE TABLE IF NOT EXISTS public.notification_deliveries (
  user_id integer NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  event_key varchar(160) NOT NULL,
  delivered_at timestamptz NOT NULL,
  PRIMARY KEY (user_id, event_key)
);

ALTER TABLE public.notification_deliveries DISABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE public.notification_deliveries FROM PUBLIC;
GRANT SELECT, INSERT, DELETE ON TABLE public.notification_deliveries TO kite_runtime;

DO $$
DECLARE
  role_name text;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
      EXECUTE format('REVOKE ALL PRIVILEGES ON TABLE public.notification_deliveries FROM %I', role_name);
    END IF;
  END LOOP;
END;
$$;

COMMIT;
