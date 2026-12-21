import { db } from '../../../lib/db.js';
import { authJsonError, applyAuthRefresh, authError, currentUser, premiumEntitled } from '../../../lib/auth.js';
import { hasAuthCredential } from '../../../lib/request-auth.js';
import { challengeData, challengeMetadata, lessonRows, moduleIsLocked } from '../../../lib/curriculum.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request) {
  try {
    const auth = hasAuthCredential(request) ? await currentUser(request) : null;
    const user = auth?.user;
    const premium = user ? await premiumEntitled(user.id) : false;
    const sql = user ? db() : null;
    const [lessons, solvedRows] = user
      ? await Promise.all([
        sql`select id, premium from lessons`,
        sql`select distinct item_id from activity where user_id = ${user.id} and kind = 'challenge'`,
      ])
      : [lessonRows, []];
    const solvedIds = new Set(solvedRows.map((row) => row.item_id));
    const payload = challengeMetadata.map((item) => {
      const locked = !premium && moduleIsLocked(item.module_id, lessons);
      return {
        ...item,
        tests: locked ? [] : (challengeData[item.id]?.tests || []).map(([prelude]) => prelude),
        locked,
        solved: solvedIds.has(item.id),
      };
    });
    const response = Response.json(payload, { headers: { 'Cache-Control': 'private, no-store' } });
    return applyAuthRefresh(request, response, auth);
  } catch (error) {
    if (hasAuthCredential(request) && error?.status) return authError(error, request);
    return authJsonError(request, 503, 'The service is temporarily unavailable. Please try again shortly.');
  }
}
