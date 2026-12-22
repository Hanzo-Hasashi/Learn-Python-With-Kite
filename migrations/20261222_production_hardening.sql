BEGIN;

-- Speed up 7-day / 30-day leaderboard and weekly achievement aggregations.
CREATE INDEX IF NOT EXISTS ix_activity_created_at_user_id
  ON public.activity (created_at, user_id);

-- Speed up all-time leaderboard ordering and user rank counts.
CREATE INDEX IF NOT EXISTS ix_users_leaderboard
  ON public.users (xp DESC, created_at ASC, id ASC);

-- Ensure the restricted runtime role can remove notification delivery rows during account deletion.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'kite_runtime') THEN
    GRANT DELETE ON TABLE public.notification_deliveries TO kite_runtime;
  END IF;
END;
$$;

COMMIT;
