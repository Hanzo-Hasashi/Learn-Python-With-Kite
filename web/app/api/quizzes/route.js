import { db } from '../../../lib/db.js';
import { authJsonError, applyAuthRefresh, authError, currentUser, premiumEntitled } from '../../../lib/auth.js';
import { hasAuthCredential } from '../../../lib/request-auth.js';
import {
  allQuizMetadata, lessonModuleMap, pythonRound,
  lessonRows, mergeLessonRows, moduleIsLocked,
} from '../../../lib/curriculum.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request) {
  let auth = null;
  try {
    auth = hasAuthCredential(request) ? await currentUser(request) : null;
  } catch (error) { return authError(error, request); }
  const lessonId = new URL(request.url).searchParams.get('lesson_id');
  let catalog = allQuizMetadata;
  if (lessonId !== null) {
    if (!lessonModuleMap[lessonId]) return authJsonError(request, 404, 'Lesson not found.');
    catalog = allQuizMetadata.filter((item) => item.lesson_ids.includes(lessonId));
  }

  try {
    const user = auth?.user;
    const sql = user ? db() : null;
    const databaseLessons = user ? await sql`select id, premium from lessons` : [];
    const lessons = user ? mergeLessonRows(lessonRows, databaseLessons) : lessonRows;
    const entitled = user ? await premiumEntitled(user.id) : false;
    let resultByQuiz = {};
    let attemptCounts = {};
    const recentByQuiz = {};
    if (user) {
      const [results, counts, recent] = await Promise.all([
        sql`select quiz_id, best_score, total_questions, updated_at from quiz_results where user_id = ${user.id}`,
        sql`select quiz_id, count(*)::int as count from quiz_attempts where user_id = ${user.id} group by quiz_id`,
        sql`select quiz_id, score, total_questions, percentage, passed, created_at, feedback_json
            from quiz_attempts where user_id = ${user.id} order by created_at desc, id desc limit 250`,
      ]);
      resultByQuiz = Object.fromEntries(results.map((item) => [item.quiz_id, item]));
      attemptCounts = Object.fromEntries(counts.map((item) => [item.quiz_id, Number(item.count)]));
      for (const item of recent) {
        const array = recentByQuiz[item.quiz_id] || (recentByQuiz[item.quiz_id] = []);
        if (array.length < 5) array.push(item);
      }
    }
    const payload = catalog.map((item) => {
      const locked = moduleIsLocked(item.module_id, lessons) && !entitled;
      const result = resultByQuiz[item.id];
      const attempts = recentByQuiz[item.id] || [];
      return {
      ...item,
      locked,
      completed: Boolean(result),
      best_score: result?.best_score ?? null,
      best_total: result?.total_questions ?? null,
      best_percentage: result?.total_questions ? pythonRound(result.best_score / result.total_questions * 100) : null,
      attempt_count: locked ? 0 : (attemptCounts[item.id] || 0),
      last_attempt: attempts[0]?.created_at ? new Date(attempts[0].created_at).toISOString()
        : result?.updated_at ? new Date(result.updated_at).toISOString() : null,
      attempts: locked ? [] : attempts.map((attempt) => ({ score: attempt.score, total: attempt.total_questions,
        percentage: attempt.percentage, passed: attempt.passed, created_at: new Date(attempt.created_at).toISOString(),
        feedback: typeof attempt.feedback_json === 'string' ? JSON.parse(attempt.feedback_json) : attempt.feedback_json })),
      };
    });
    const response = Response.json(payload, { headers: { 'Cache-Control': 'private, no-store' } });
    return applyAuthRefresh(request, response, auth);
  } catch (error) {
    if (hasAuthCredential(request) && error?.status) return authError(error, request);
    return authJsonError(request, 503, 'The service is temporarily unavailable. Please try again shortly.');
  }
}
