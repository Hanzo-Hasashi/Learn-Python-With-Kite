import { applyAuthRefresh, authError, COOKIE_SESSION, currentUser } from '../../../../lib/auth.js';
import { db } from '../../../../lib/db.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request) {
  try {
    const auth = await currentUser(request);
    const { user } = auth;
    const sql = db();
    const sessions = await sql`select id, created_at, last_seen_at, expires_at, remember_me, user_agent
      from auth_sessions where user_id = ${user.id} and revoked_at is null and expires_at > now()
      order by created_at desc`;
    const currentId = request.cookies.get(COOKIE_SESSION)?.value;
    const response = Response.json(sessions.map((item) => ({
      id: item.id, current: item.id === currentId,
      created_at: new Date(item.created_at).toISOString(),
      last_seen_at: new Date(item.last_seen_at).toISOString(),
      expires_at: new Date(item.expires_at).toISOString(),
      remember_me: item.remember_me, device: item.user_agent,
    })), { headers: { 'Cache-Control': 'private, no-store' } });
    return applyAuthRefresh(request, response, auth);
  } catch (error) { return authError(error, request); }
}
