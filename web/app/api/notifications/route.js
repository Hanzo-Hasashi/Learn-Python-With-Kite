import { applyAuthRefresh, authError, currentUser } from '../../../lib/auth.js';
import { db } from '../../../lib/db.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request) {
  try {
    const auth = await currentUser(request);
    const { user } = auth;
    const rows = await db()`select id, title, body, category, read, target_route, created_at
      from notifications where user_id = ${user.id} order by created_at desc limit 100`;
    const response = Response.json(rows.map((notice) => ({ ...notice, created_at: new Date(notice.created_at).toISOString() })),
      { headers: { 'Cache-Control': 'private, no-store' } });
    return applyAuthRefresh(request, response, auth);
  } catch (error) { return authError(error, request); }
}

export async function DELETE(request) {
  try {
    const auth = await currentUser(request, { write: true });
    await db()`delete from notifications where user_id = ${auth.user.id}`;
    const response = Response.json({ ok: true }, { headers: { 'Cache-Control': 'private, no-store' } });
    return applyAuthRefresh(request, response, auth);
  } catch (error) { return authError(error, request); }
}
