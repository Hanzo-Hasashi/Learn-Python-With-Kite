import { authJson, applyAuthRefresh, authError, currentUser } from '../../../../../lib/auth.js';
import { db } from '../../../../../lib/db.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request, { params }) {
  try {
    const auth = await currentUser(request, { write: true });
    const { noticeId } = await params;
    if (!/^\d+$/.test(noticeId)) return authJson(request, { detail: 'Notification not found.' }, { status: 404 });
    const changed = await db()`update notifications set read = true where id = ${Number(noticeId)} and user_id = ${auth.user.id} returning id`;
    if (!changed.length) return authJson(request, { detail: 'Notification not found.' }, { status: 404 });
    const response = Response.json({ ok: true }, { headers: { 'Cache-Control': 'private, no-store' } });
    return applyAuthRefresh(request, response, auth);
  } catch (error) { return authError(error, request); }
}
