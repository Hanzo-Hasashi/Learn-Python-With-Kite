import { createHash, randomBytes } from 'node:crypto';
import { authJsonError, authJson, applyAuthRefresh, authError, currentUser, premiumEntitled } from '../../../../../lib/auth.js';
import { db } from '../../../../../lib/db.js';
import { jsonError, lessonRows, mergeLessonRows, moduleIsLocked, pythonRound, quizInfo, quizQuestions } from '../../../../../lib/curriculum.js';
import { hasAuthCredential } from '../../../../../lib/request-auth.js';
import { earnedAchievementIds, notifyNewAchievements } from '../../../../../lib/achievements.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request, { params }) {
  const { quizId } = await params;
  const lessonId = new URL(request.url).searchParams.get('lesson_id');
  const questions = quizQuestions(quizId);
  const metadata = quizInfo(quizId);
  if (!questions || !metadata) return authJsonError(request, 404, 'Quiz not found.');
  if (lessonId !== null && !metadata.lesson_ids.includes(lessonId)) return authJsonError(request, 404, 'Quiz not found.');

  let auth = null;
  try { auth = hasAuthCredential(request) ? await currentUser(request, { write: true }) : null; }
  catch (error) { return authError(error, request); }
  let payload;
  try { payload = await request.json(); }
  catch { return authJsonError(request, 422, 'Request body must be valid JSON.'); }
  if (!payload || !Array.isArray(payload.answers) || payload.answers.length > 30
      || payload.answers.some((answer) => !Number.isInteger(answer))) {
    return authJsonError(request, 422, 'Answers must be a list of integers.');
  }
  const submissionId = payload.submission_id ?? null;
  if (submissionId !== null && (typeof submissionId !== 'string' || submissionId.length < 16
      || submissionId.length > 64 || !/^[a-f0-9-]+$/.test(submissionId))) {
    return authJsonError(request, 422, 'Submission ID is invalid.');
  }
  if (payload.answers.length !== questions.length) return authJsonError(request, 400, 'Submit one answer for every question.');
  if (payload.answers.some((answer, index) => answer < -1 || answer >= questions[index].options.length)) {
    return authJsonError(request, 400, 'One or more selected answers are not valid.');
  }
  const sql = auth ? db() : null;
  try {
    const databaseLessons = auth ? await sql`select id, premium from lessons` : [];
    const lessons = auth ? mergeLessonRows(lessonRows, databaseLessons) : lessonRows;
    const premium = auth ? await premiumEntitled(auth.user.id) : false;
    if (moduleIsLocked(metadata.module_id, lessons) && !premium) {
      return authJsonError(request, 402, 'This quiz is part of Kite Premium.');
    }
  } catch {
    return authJsonError(request, 503, 'The service is temporarily unavailable. Please try again shortly.');
  }

  const score = payload.answers.reduce((sum, answer, index) => sum + (answer === questions[index].answer ? 1 : 0), 0);
  const total = questions.length;
  const percentage = pythonRound(score / total * 100);
  const passed = percentage >= metadata.pass_threshold;
  const feedback = questions.map((question, index) => {
    const answer = payload.answers[index];
    return { question: question.question, type: question.type || 'multiple_choice',
      your_answer: answer >= 0 ? question.options[answer] : null,
      correct: answer === question.answer, correct_option: question.options[question.answer],
      explanation: question.explanation || 'Compare the selected answer with the concept taught in the lesson.' };
  });
  if (!auth) {
    return authJson(request, { score, total, percentage, passed, pass_threshold: metadata.pass_threshold,
      attempt_number: null, xp_awarded: 0, total_xp: null, guest: true, submission_id: submissionId,
      feedback, review_lesson_ids: metadata.lesson_ids, practice_challenge_id: metadata.practice_challenge_id },
    { headers: { 'Cache-Control': 'private, no-store' } });
  }

  const requestHash = createHash('sha256').update(JSON.stringify(payload.answers)).digest('hex');
  try {
    const result = await sql.begin(async (tx) => {
      const [profile] = await tx`select id, xp, streak, best_streak, last_active, settings
        from users where id = ${auth.user.id} for update`;
      if (submissionId) {
        const [existing] = await tx`select request_hash, result_json from quiz_attempts
          where user_id = ${auth.user.id} and quiz_id = ${quizId} and submission_id = ${submissionId} limit 1`;
        if (existing) {
          if (existing.request_hash !== requestHash) return { status: 409, body: { detail: 'This submission has already been saved with different answers.' } };
          return { status: 200, body: typeof existing.result_json === 'string' ? JSON.parse(existing.result_json) : existing.result_json };
        }
      }
      const earnedBefore = await earnedAchievementIds(tx, auth.user.id);
      const [activity] = await tx`select id from activity where user_id = ${auth.user.id}
        and kind = 'quiz' and item_id = ${quizId} limit 1`;
      const awarded = score * 5 && !activity ? score * 5 : 0;
      const attemptCount = await tx`select count(*)::int as count from quiz_attempts
        where user_id = ${auth.user.id} and quiz_id = ${quizId}`;
      const attemptNumber = Number(attemptCount[0]?.count || 0) + 1;
      const now = new Date();
      let streak = Number(profile.streak || 0);
      const today = now.toISOString().slice(0, 10);
      const lastDay = profile.last_active ? new Date(profile.last_active).toISOString().slice(0, 10) : null;
      const yesterday = new Date(now.getTime() - 86400000).toISOString().slice(0, 10);
      if (lastDay !== today) streak = lastDay === yesterday ? streak + 1 : 1;
      const totalXp = Number(profile.xp || 0) + awarded;
      const resultBody = { score, total, percentage, passed, pass_threshold: metadata.pass_threshold,
        attempt_number: attemptNumber, xp_awarded: awarded, total_xp: totalXp, guest: false,
        submission_id: submissionId, feedback, review_lesson_ids: metadata.lesson_ids,
        practice_challenge_id: metadata.practice_challenge_id };
      await tx`insert into quiz_results (user_id, quiz_id, best_score, total_questions, updated_at)
        values (${auth.user.id}, ${quizId}, ${score}, ${total}, now())
        on conflict (user_id, quiz_id) do update set
          best_score = greatest(quiz_results.best_score, excluded.best_score),
          total_questions = case when excluded.best_score > quiz_results.best_score then excluded.total_questions else quiz_results.total_questions end,
          updated_at = case when excluded.best_score > quiz_results.best_score then now() else quiz_results.updated_at end`;
      await tx`insert into quiz_attempts (user_id, quiz_id, score, total_questions, percentage, passed,
        feedback_json, submission_id, request_hash, result_json, created_at)
        values (${auth.user.id}, ${quizId}, ${score}, ${total}, ${percentage}, ${passed}, ${JSON.stringify(feedback)},
          ${submissionId}, ${submissionId ? requestHash : null}, ${JSON.stringify(resultBody)}, now())`;
      await tx`update users set xp = ${totalXp}, streak = ${streak}, best_streak = greatest(best_streak, ${streak}),
        last_active = case when ${lastDay === today} then last_active else now() end where id = ${auth.user.id}`;
      if (awarded) await tx`insert into activity (user_id, kind, item_id, xp, created_at)
        values (${auth.user.id}, 'quiz', ${quizId}, ${awarded}, now()) on conflict do nothing`;
      let notify = true;
      try {
        const settings = typeof profile.settings === 'string' ? JSON.parse(profile.settings || '{}') : profile.settings;
        notify = settings?.notifications !== false;
      } catch { /* Keep notifications enabled if a stored preference is malformed. */ }
      if (notify) {
        const event = 'quiz-attempt:' + quizId + ':' + (submissionId || randomBytes(16).toString('hex'));
        const noticeBody = `You scored ${score}/${total} (${percentage}%) and ${passed ? 'passed.' : 'did not pass.'}${awarded ? ` You earned ${awarded} XP.` : ''}`;
        await tx`insert into notifications (user_id, title, body, category, read, event_key, target_route, created_at)
          values (${auth.user.id}, 'Quiz result saved', ${noticeBody}, 'learning', false, ${event}, 'quiz', now())
          on conflict (user_id, event_key) do nothing`;
        if ([3, 7, 12, 30].includes(streak) && lastDay !== today) {
          await tx`insert into notifications (user_id, title, body, category, read, event_key, target_route, created_at)
            values (${auth.user.id}, ${streak + '-day learning streak'}, ${'You learned on ' + streak + ' consecutive days. Keep it going!'},
              'achievements', false, ${'streak-milestone:' + streak}, 'progress', now()) on conflict (user_id, event_key) do nothing`;
        }
      }
      await notifyNewAchievements(tx, auth.user.id, earnedBefore);
      return { status: 200, body: resultBody };
    });
    const response = Response.json(result.body, { status: result.status, headers: { 'Cache-Control': 'private, no-store' } });
    return applyAuthRefresh(request, response, auth);
  } catch (error) { return authError(error, request); }
}
