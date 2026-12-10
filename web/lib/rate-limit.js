import { createHash } from 'node:crypto';
import { db } from './db.js';

/** Shared fixed-window limiter backed by Postgres (safe across Vercel instances). */
export async function enforceRateLimit(request, action, identity, limit, windowSeconds) {
  const forwarded = request.headers.get('x-real-ip')
    || request.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
    || 'unknown';
  const key = createHash('sha256')
    .update(`${action}\0${forwarded}\0${String(identity || '').trim().toLowerCase()}`)
    .digest('hex');
  const sql = db();
  // Keep old identities bounded without requiring a process-local timer or a cron job.
  await sql`with expired as (
    select ctid from api_rate_limits where expires_at < now() order by expires_at limit 100
  ) delete from api_rate_limits where ctid in (select ctid from expired)`;
  const [row] = await sql`insert into api_rate_limits (bucket_key, window_started_at, attempt_count, expires_at)
    values (${key}, now(), 1, now() + (${windowSeconds} * interval '1 second'))
    on conflict (bucket_key) do update set
      window_started_at = case when api_rate_limits.expires_at <= now() then now() else api_rate_limits.window_started_at end,
      attempt_count = case when api_rate_limits.expires_at <= now() then 1 else api_rate_limits.attempt_count + 1 end,
      expires_at = case when api_rate_limits.expires_at <= now()
        then now() + (${windowSeconds} * interval '1 second') else api_rate_limits.expires_at end
    returning attempt_count, window_started_at, expires_at`;
  if (Number(row.attempt_count) > limit) {
    const retryAfter = Math.max(1, Math.ceil((new Date(row.expires_at).getTime() - Date.now()) / 1000));
    throw Object.assign(new Error('Too many attempts. Please wait a little while and try again.'), {
      status: 429, retryAfter,
    });
  }
}
