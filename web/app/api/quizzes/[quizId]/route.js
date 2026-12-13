import { db } from '../../../../lib/db.js';
import { hasAuthCredential } from '../../../../lib/request-auth.js';
import { authJsonError, applyAuthRefresh, authError, currentUser, premiumEntitled } from '../../../../lib/auth.js';
import {
  jsonError, lessonModuleMap, lessonRows, mergeLessonRows, moduleIsLocked, quizInfo, quizQuestions,
} from '../../../../lib/curriculum.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function scopeIsValid(metadata, lessonId) {
  return lessonId === null || metadata.lesson_ids.includes(lessonId);
}

export async function GET(request, { params }) {
  let auth = null;
  try { auth = hasAuthCredential(request) ? await currentUser(request) : null; }
  catch (error) { return authError(error, request); }
  const { quizId } = await params;
  const lessonId = new URL(request.url).searchParams.get('lesson_id');
  const questions = quizQuestions(quizId);
  const metadata = quizInfo(quizId);
  if (!questions || !metadata) return authJsonError(request, 404, 'Quiz not found.');
  if (!scopeIsValid(metadata, lessonId)) return authJsonError(request, 404, 'Quiz not found.');

  try {
    const databaseLessons = auth
      ? await db()`select id, premium from lessons`
      : [];
    const lessons = auth ? mergeLessonRows(lessonRows, databaseLessons) : lessonRows;
    const premium = auth ? await premiumEntitled(auth.user.id) : false;
    if (moduleIsLocked(metadata.module_id, lessons) && !premium) {
      return authJsonError(request, 402, 'This quiz is part of Kite Premium.');
    }
    const response = Response.json({
      id: quizId,
      title: metadata.title,
      topic: metadata.topic,
      module_id: metadata.module_id,
      module_title: metadata.module_title,
      difficulty: metadata.difficulty,
      pass_threshold: metadata.pass_threshold,
      lesson_ids: metadata.lesson_ids,
      practice_challenge_id: metadata.practice_challenge_id,
      questions: questions.map((question) => ({
        question: question.question,
        type: question.type || 'multiple_choice',
        options: question.options,
        ...(question.code ? { code: question.code } : {}),
      })),
    }, { headers: { 'Cache-Control': 'private, no-store' } });
    return applyAuthRefresh(request, response, auth);
  } catch (error) {
    if (hasAuthCredential(request) && error?.status) return authError(error, request);
    return authJsonError(request, 503, 'The service is temporarily unavailable. Please try again shortly.');
  }
}
