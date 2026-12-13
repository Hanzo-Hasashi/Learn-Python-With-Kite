import { db } from '../../../lib/db.js';
import { authJsonError, applyAuthRefresh, authError, currentUser, premiumEntitled } from '../../../lib/auth.js';
import { hasAuthCredential } from '../../../lib/request-auth.js';
import { challengeData, challengeMetadata, lessonRows, mergeLessonRows, moduleIsLocked } from '../../../lib/curriculum.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request) {
  try {
    const auth = hasAuthCredential(request) ? await currentUser(request) : null;
    const user = auth?.user;
    const premium = user ? await premiumEntitled(user.id) : false;
    const databaseLessons = user ? await db()`select id, premium from lessons` : [];
    const lessons = user ? mergeLessonRows(lessonRows, databaseLessons) : lessonRows;
    const payload = challengeMetadata.map((item) => {
      const locked = !premium && moduleIsLocked(item.module_id, lessons);
      return {
        ...item,
        tests: locked ? [] : (challengeData[item.id]?.tests || []).map(([prelude]) => prelude),
        locked,
      };
    });
    const response = Response.json(payload, { headers: { 'Cache-Control': 'private, no-store' } });
    return applyAuthRefresh(request, response, auth);
  } catch (error) {
    if (hasAuthCredential(request) && error?.status) return authError(error, request);
    return authJsonError(request, 503, 'The service is temporarily unavailable. Please try again shortly.');
  }
}
