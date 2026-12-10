-- Shared API rate limits for serverless Next.js instances.
-- Apply once to Supabase before deploying the Next.js API.
create table if not exists public.api_rate_limits (
  bucket_key text primary key,
  window_started_at timestamptz not null,
  attempt_count integer not null check (attempt_count > 0),
  expires_at timestamptz not null
);

create index if not exists api_rate_limits_expires_at_idx
  on public.api_rate_limits (expires_at);

revoke all on public.api_rate_limits from public, anon, authenticated, service_role;
-- Fail the migration if the restricted runtime role has not been provisioned.
grant select, insert, update, delete on public.api_rate_limits to kite_runtime;
