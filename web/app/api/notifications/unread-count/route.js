import { authJson, applyAuthRefresh, authError, currentUser } from '../../../../lib/auth.js';
import { db } from '../../../../lib/db.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request) {
  try {
    const access = request.headers.get('authorization') || request.cookies.get('kite_access')?.value;
    if (!access) return authJson(request, { count: 0 }, { headers: { 'Cache-Control': 'private, no-store' } });
    const auth = await currentUser(request);
    const [row] = await db()`select count(*)::int as count from notifications where user_id = ${auth.user.id} and read = false`;
    const response = Response.json({ count: Number(row?.count || 0) }, { headers: { 'Cache-Control': 'private, no-store' } });
    return applyAuthRefresh(request, response, auth);
  } catch (error) { return authError(error, request); }
}
