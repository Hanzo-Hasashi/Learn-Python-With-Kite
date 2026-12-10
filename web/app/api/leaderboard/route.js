import { authJsonError, applyAuthRefresh, authError, currentUser } from '../../../lib/auth.js';
import { db } from '../../../lib/db.js';
import { jsonError } from '../../../lib/curriculum.js';
import { hasAuthCredential } from '../../../lib/request-auth.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request) {
  const url = new URL(request.url);
  const period = url.searchParams.get('period') || 'all';
  if (!['week', 'month', 'all'].includes(period)) return authJsonError(request, 400, 'Choose week, month or all.');
  try {
    const auth = hasAuthCredential(request) ? await currentUser(request) : null;
    const sql = db();
    const users = await sql`select id, name, xp, created_at from users`;
    const scores = new Map(users.map((user) => [user.id, period === 'all' ? Number(user.xp || 0) : 0]));
    if (period !== 'all') {
      const days = period === 'week' ? 7 : 30;
      const activity = await sql`select user_id, sum(xp)::int as xp from activity
        where created_at >= now() - (${days} * interval '1 day') group by user_id`;
      for (const row of activity) scores.set(row.user_id, Number(row.xp || 0));
    }
    const ranked = [...users].sort((a, b) => (scores.get(b.id) || 0) - (scores.get(a.id) || 0)
      || new Date(a.created_at) - new Date(b.created_at) || Number(a.id) - Number(b.id));
    const index = auth ? ranked.findIndex((item) => item.id === auth.user.id) : -1;
    const response = Response.json({
      period,
      leaders: ranked.slice(0, 10).map((user, offset) => ({
        rank: offset + 1, name: String(user.name || '').split(/\s+/)[0], xp: scores.get(user.id) || 0,
      })),
      current: auth ? { rank: index >= 0 ? index + 1 : null, xp: scores.get(auth.user.id) || 0 } : null,
    }, { headers: { 'Cache-Control': 'private, no-store' } });
    return applyAuthRefresh(request, response, auth);
  } catch (error) {
    if (hasAuthCredential(request) && error?.status) return authError(error, request);
    return authJsonError(request, 503, 'The service is temporarily unavailable. Please try again shortly.');
  }
}
