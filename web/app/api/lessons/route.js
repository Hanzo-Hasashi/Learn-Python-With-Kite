import { db } from '../../../lib/db.js';
import { authJsonError, applyAuthRefresh, authError, currentUser, premiumEntitled } from '../../../lib/auth.js';
import { hasAuthCredential } from '../../../lib/request-auth.js';
import { jsonError, lessonPayload, lessonRows } from '../../../lib/curriculum.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request) {
  try {
    const auth = hasAuthCredential(request) ? await currentUser(request) : null;
    const user = auth?.user || null;
    const sql = user ? db() : null;
    const [rows, progressRows, premium] = user
      ? await Promise.all([
        sql`select id, title, description, order_num, premium from lessons order by order_num`,
        sql`select lesson_id, completed from lesson_progress where user_id = ${user.id}`,
        premiumEntitled(user.id),
      ])
      : [lessonRows, [], false];
    const progress = Object.fromEntries(progressRows.map((item) => [item.lesson_id, item]));
    const response = Response.json(rows.map((row) => lessonPayload(row, progress, premium)), {
      headers: {
        'Cache-Control': user ? 'private, no-store' : 'public, max-age=60, stale-while-revalidate=300',
      },
    });
    return applyAuthRefresh(request, response, auth);
  } catch (error) {
    if (hasAuthCredential(request) && error?.status) return authError(error, request);
    return authJsonError(request, 503, 'The service is temporarily unavailable. Please try again shortly.');
  }
}
