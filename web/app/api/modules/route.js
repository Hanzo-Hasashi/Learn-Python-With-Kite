import { db } from '../../../lib/db.js';
import { authJsonError, applyAuthRefresh, authError, currentUser, premiumEntitled } from '../../../lib/auth.js';
import { hasAuthCredential } from '../../../lib/request-auth.js';
import {
  challengeMetadata, jsonError, lessonPayload, pythonRound,
  lessonOnlyQuizMetadata, lessonRows, mergeLessonRows, moduleIsLocked, modules, quizMetadata,
} from '../../../lib/curriculum.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request) {
  try {
    const auth = hasAuthCredential(request) ? await currentUser(request) : null;
    const user = auth?.user;
    const sql = user ? db() : null;
    const databaseRows = user
      ? await sql`select id, title, description, order_num, premium
                  from lessons order by order_num`
      : [];
    const rows = user ? mergeLessonRows(lessonRows, databaseRows) : lessonRows;
    const progressRows = user ? await sql`select lesson_id, completed from lesson_progress where user_id = ${user.id}` : [];
    const progress = Object.fromEntries(progressRows.map((item) => [item.lesson_id, item]));
    const premium = user ? await premiumEntitled(user.id) : false;
    const lessons = rows.map((row) => lessonPayload(row, progress, premium));
    const [quizResults, attempts] = user ? await Promise.all([
      sql`select quiz_id, best_score, total_questions from quiz_results where user_id = ${user.id}`,
      sql`select quiz_id, count(*)::int as count from quiz_attempts where user_id = ${user.id} group by quiz_id`,
    ]) : [[], []];
    const resultById = Object.fromEntries(quizResults.map((item) => [item.quiz_id, item]));
    const attemptCounts = Object.fromEntries(attempts.map((item) => [item.quiz_id, Number(item.count)]));
    const quizzes = [...quizMetadata, ...lessonOnlyQuizMetadata];
    const result = modules.map((module) => {
      const moduleLessons = lessons
        .filter((lesson) => lesson.module_id === module.id)
        .sort((left, right) => left.module_lesson_order - right.module_lesson_order);
      const moduleQuizzes = quizzes.filter((item) => item.module_id === module.id);
      const moduleChallenges = challengeMetadata.filter((item) => item.module_id === module.id);
      const locked = moduleLessons.length > 0 && moduleLessons.every((lesson) => lesson.locked);
      const availableQuizzes = locked ? [] : moduleQuizzes;
      const moduleQuizResults = availableQuizzes.map((quiz) => resultById[quiz.id]).filter(Boolean);
      const bestPercentages = moduleQuizResults.filter((item) => item.total_questions)
        .map((item) => pythonRound(item.best_score / item.total_questions * 100));
      return {
        ...module,
        locked,
        completed_lessons: moduleLessons.filter((lesson) => lesson.completed).length,
        lesson_count: moduleLessons.length,
        lessons: moduleLessons,
        quiz_count: moduleQuizzes.length,
        completed_quizzes: moduleQuizResults.length,
        quiz_attempt_count: availableQuizzes.reduce((sum, quiz) => sum + (attemptCounts[quiz.id] || 0), 0),
        average_quiz_score: bestPercentages.length
          ? pythonRound(bestPercentages.reduce((sum, value) => sum + value, 0) / bestPercentages.length) : null,
        quizzes: moduleQuizzes.map((item) => ({
          ...item,
          locked,
          completed: !locked && Boolean(resultById[item.id]),
          best_percentage: !locked && resultById[item.id]?.total_questions
            ? pythonRound(resultById[item.id].best_score / resultById[item.id].total_questions * 100) : null,
          attempt_count: locked ? 0 : (attemptCounts[item.id] || 0),
        })),
        challenge_count: moduleChallenges.length,
        challenges: moduleChallenges.map((item) => ({ ...item, locked })),
      };
    });
    const response = Response.json(result, { headers: { 'Cache-Control': 'private, no-store' } });
    return applyAuthRefresh(request, response, auth);
  } catch (error) {
    if (hasAuthCredential(request) && error?.status) return authError(error, request);
    return authJsonError(request, 503, 'The service is temporarily unavailable. Please try again shortly.');
  }
}
