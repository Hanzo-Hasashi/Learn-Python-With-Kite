import { authJsonError, applyAuthRefresh, authError, currentUser } from '../../../lib/auth.js';
import { db } from '../../../lib/db.js';
import { hasAuthCredential } from '../../../lib/request-auth.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function firstName(name) {
  return String(name || '').split(/\s+/)[0];
}

export async function GET(request) {
  const url = new URL(request.url);
  const period = url.searchParams.get('period') || 'all';
  if (!['week', 'month', 'all'].includes(period)) return authJsonError(request, 400, 'Choose week, month or all.');
  try {
    const auth = hasAuthCredential(request) ? await currentUser(request) : null;
    const sql = db();
    let leaderRows;
    let current = null;
    if (period === 'all') {
      const [topRows, meRows] = await Promise.all([
        sql`select id, name, xp
            from users
            order by xp desc, created_at asc, id asc
            limit 10`,
        auth?.user
          ? sql`select u.xp,
                  1 + (select count(*)::int from users other
                       where other.xp > u.xp
                          or (other.xp = u.xp and other.created_at < u.created_at)
                          or (other.xp = u.xp and other.created_at = u.created_at and other.id < u.id)) as rank
                from users u
                where u.id = ${auth.user.id}`
          : Promise.resolve([]),
      ]);
      leaderRows = topRows;
      if (auth?.user) {
        const me = meRows[0];
        current = { rank: me ? Number(me.rank) : null, xp: Number(me?.xp || 0) };
      }
    } else {
      const days = period === 'week' ? 7 : 30;
      const [topRows, meRows] = await Promise.all([
        sql`with scores as (
              select user_id, sum(xp)::int as xp
              from activity
              where created_at >= now() - (${days} * interval '1 day')
              group by user_id
              having sum(xp) > 0
            )
            select u.id, u.name, s.xp
            from scores s
            join users u on u.id = s.user_id
            order by s.xp desc, u.created_at asc, u.id asc
            limit 10`,
        auth?.user
          ? sql`with scores as (
                  select user_id, sum(xp)::int as xp
                  from activity
                  where created_at >= now() - (${days} * interval '1 day')
                  group by user_id
                  having sum(xp) > 0
                ),
                me as (
                  select u.id, u.created_at, coalesce(s.xp, 0)::int as xp
                  from users u
                  left join scores s on s.user_id = u.id
                  where u.id = ${auth.user.id}
                )
                select me.xp,
                  case when me.xp > 0 then
                    1 + (select count(*)::int from scores s join users u on u.id = s.user_id
                         where s.xp > me.xp
                            or (s.xp = me.xp and u.created_at < me.created_at)
                            or (s.xp = me.xp and u.created_at = me.created_at and u.id < me.id))
                  else null end as rank
                from me`
          : Promise.resolve([]),
      ]);
      leaderRows = topRows;
      if (auth?.user) {
        const me = meRows[0];
        current = {
          rank: me?.rank == null ? null : Number(me.rank),
          xp: Number(me?.xp || 0),
        };
      }
    }
    const leaders = leaderRows.map((row, index) => ({
      rank: index + 1,
      name: firstName(row.name),
      xp: Number(row.xp || 0),
    }));
    const response = Response.json({
      period,
      leaders,
      current,
    }, { headers: { 'Cache-Control': 'private, no-store' } });
    return applyAuthRefresh(request, response, auth);
  } catch (error) {
    if (hasAuthCredential(request) && error?.status) return authError(error, request);
    return authJsonError(request, 503, 'The service is temporarily unavailable. Please try again shortly.');
  }
}
