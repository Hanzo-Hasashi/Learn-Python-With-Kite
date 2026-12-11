import { authJsonError, applyAuthRefresh, authError, currentUser } from '../../../lib/auth.js';
import { db } from '../../../lib/db.js';
import { jsonError } from '../../../lib/curriculum.js';
import { hasAuthCredential } from '../../../lib/request-auth.js';
import { rankLeaderboard } from '../../../lib/leaderboard.mjs';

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
    const leaderboard = rankLeaderboard(users, scores, period, auth?.user.id);
    const response = Response.json({
      period,
      ...leaderboard,
    }, { headers: { 'Cache-Control': 'private, no-store' } });
    return applyAuthRefresh(request, response, auth);
  } catch (error) {
    if (hasAuthCredential(request) && error?.status) return authError(error, request);
    return authJsonError(request, 503, 'The service is temporarily unavailable. Please try again shortly.');
  }
}
