import { db } from '../../../lib/db.js';
import { authJsonError, applyAuthRefresh, authError, currentUser, premiumEntitled } from '../../../lib/auth.js';
import { hasAuthCredential } from '../../../lib/request-auth.js';
import { jsonError, lessonPayload, lessonRows, mergeLessonRows } from '../../../lib/curriculum.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request) {
  try {
    const auth = hasAuthCredential(request) ? await currentUser(request) : null;
    const user = auth?.user || null;
    const databaseRows = user
      ? await db()`select id, title, description, order_num, premium
                  from lessons order by order_num`
      : [];
    const rows = user ? mergeLessonRows(lessonRows, databaseRows) : lessonRows;
    const progressRows = user ? await db()`select lesson_id, completed from lesson_progress where user_id = ${user.id}` : [];
    const progress = Object.fromEntries(progressRows.map((item) => [item.lesson_id, item]));
    const premium = user ? await premiumEntitled(user.id) : false;
    const response = Response.json(rows.map((row) => lessonPayload(row, progress, premium)), {
      headers: { 'Cache-Control': 'private, no-store' },
    });
    return applyAuthRefresh(request, response, auth);
  } catch (error) {
    if (hasAuthCredential(request) && error?.status) return authError(error, request);
    return authJsonError(request, 503, 'The service is temporarily unavailable. Please try again shortly.');
  }
}
