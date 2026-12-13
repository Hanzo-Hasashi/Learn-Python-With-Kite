import { authJsonError, applyAuthRefresh, authError, currentUser, premiumEntitled, userPayload } from '../../../lib/auth.js';
import { db } from '../../../lib/db.js';
import { challengeData, jsonError, lessonOnlyQuizMetadata, lessonRows, mergeLessonRows, moduleIsLocked, pythonRound, quizMetadata } from '../../../lib/curriculum.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function isoDay(date) { return date.toISOString().slice(0, 10); }

export async function GET(request) {
  try {
    const auth = await currentUser(request);
    const { user } = auth;
    const sql = db();
    const weekStart = new Date();
    weekStart.setUTCHours(0, 0, 0, 0);
    weekStart.setUTCDate(weekStart.getUTCDate() - 6);
    const [progress, activity, results, attempts, databaseLessons, fixedErrors, users, weeklyActivityRows] = await Promise.all([
      sql`select lesson_id, completed from lesson_progress where user_id = ${user.id}`,
      sql`select kind, item_id, xp, created_at from activity where user_id = ${user.id} order by created_at desc limit 30`,
      sql`select quiz_id, best_score, total_questions from quiz_results where user_id = ${user.id}`,
      sql`select quiz_id from quiz_attempts where user_id = ${user.id}`,
      sql`select id, premium from lessons`,
      sql`select count(*)::int as count from playground_errors where user_id = ${user.id} and fixed_at is not null`,
      sql`select id, name, xp, streak, best_streak, last_active, created_at from users`,
      sql`select kind, xp, created_at from activity where created_at >= ${weekStart.toISOString()}
        and user_id = ${user.id}`,
    ]);
    const lessons = mergeLessonRows(lessonRows, databaseLessons);
    const challengeRows = await sql`select distinct item_id from activity where user_id = ${user.id} and kind = 'challenge'`;
    const entitlement = await premiumEntitled(user.id);
    const profile = await userPayload(user);
    const isLocked = (moduleId) => moduleIsLocked(moduleId, lessons) && !entitlement;
    const completed = progress.filter((item) => item.completed).map((item) => item.lesson_id);
    const started = progress.filter((item) => !item.completed).map((item) => item.lesson_id);
    const resultMap = Object.fromEntries(results.map((result) => [result.quiz_id, result]));
    const available = [...quizMetadata, ...lessonOnlyQuizMetadata].filter((item) => !isLocked(item.module_id));
    const availableIds = new Set(available.map((item) => item.id));
    const percentages = Object.fromEntries(Object.entries(resultMap)
      .filter(([id, result]) => availableIds.has(id) && result.total_questions)
      .map(([id, result]) => [id, pythonRound(result.best_score / result.total_questions * 100)]));
    const bestPercentages = Object.values(percentages);
    const recommendations = available.filter((item) => !item.lesson_only).map((item) => {
      const percentage = percentages[item.id] ?? null;
      const result = resultMap[item.id];
      return { item, percentage, result };
    }).filter(({ item, percentage }) => percentage === null || percentage < item.pass_threshold)
      .map(({ item, percentage, result }) => ({
        id: item.id, title: item.title, module_id: item.module_id, module_title: item.module_title,
        percentage,
        reason: result ? 'Review this topic and retry your assessment.' : 'Take this assessment to check your understanding.',
      }))
      .sort((a, b) => (a.percentage === null ? 1 : 0) - (b.percentage === null ? 1 : 0)
        || (a.percentage ?? 101) - (b.percentage ?? 101)).slice(0, 5);
    const solved = new Set(challengeRows.map((item) => item.item_id));
    const publishedLessons = new Set(lessons.map((item) => item.id));
    const weeklyScores = new Map(users.map((item) => [item.id, 0]));
    const weeklyRows = await sql`select user_id, xp from activity where created_at >= now() - interval '7 days'`;
    for (const row of weeklyRows) weeklyScores.set(row.user_id, (weeklyScores.get(row.user_id) || 0) + Number(row.xp || 0));
    const ranked = [...users].sort((a, b) => (weeklyScores.get(b.id) || 0) - (weeklyScores.get(a.id) || 0)
      || new Date(a.created_at) - new Date(b.created_at) || Number(a.id) - Number(b.id));
    const rank = ranked.findIndex((item) => item.id === user.id) + 1 || null;
    const finalResult = resultMap['python-final-assessment'];
    const catalog = [
      ['first-lesson', 'First Lesson', 'Complete a lesson.', completed.length > 0],
      ['quiz-master', 'Quiz Master', 'Score at least 80% on a quiz.', results.some((item) => item.total_questions && item.best_score / item.total_questions >= 0.8)],
      ['coding-star', 'Coding Star', 'Pass a coding challenge.', solved.size > 0],
      ['python-pro', 'Python Pro', 'Complete every published lesson and challenge.',
        publishedLessons.size > 0 && [...publishedLessons].every((id) => completed.includes(id))
        && Object.keys(challengeData).length > 0 && Object.keys(challengeData).every((id) => solved.has(id))],
      ['12-day-streak', '12-Day Streak', 'Maintain a 12-day learning streak.', Number(profile.streak || 0) >= 12],
      ['bug-hunter', 'Bug Hunter', 'Fix ten Playground errors.', Number(fixedErrors[0]?.count || 0) >= 10],
      ['top-10', 'Top 10', 'Rank in the top ten for weekly XP.', (weeklyScores.get(user.id) || 0) > 0 && rank !== null && rank <= 10],
      ['certified', 'Certified', 'Pass the comprehensive final assessment.',
        Boolean(finalResult?.total_questions && finalResult.best_score / finalResult.total_questions >= 0.8)],
    ].map(([id, name, description, earned]) => ({ id, name, description, earned }));
    const weekly = new Map();
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    for (let offset = 6; offset >= 0; offset -= 1) {
      const day = new Date(today.getTime() - offset * 86400000);
      weekly.set(isoDay(day), { xp: 0, activities: 0 });
    }
    for (const item of weeklyActivityRows) {
      const day = isoDay(new Date(item.created_at));
      const values = weekly.get(day);
      if (values) { values.xp += Number(item.xp); values.activities += 1; }
    }
    const allAchievements = catalog.filter((item) => item.earned).map((item) => item.name);
    const totalLessons = lessons.length;
    const weeklyActivity = [...weekly].map(([date, values]) => ({
      date, weekday: new Date(`${date}T00:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' }), ...values,
    }));
    const response = Response.json({
      xp: profile.xp, streak: profile.streak, completed_lessons: completed, started_lessons: started,
      activities: activity.map((item) => ({ kind: item.kind, item_id: item.item_id, xp: item.xp, at: new Date(item.created_at).toISOString() })),
      achievements: allAchievements, achievement_catalog: catalog, achievement_count: allAchievements.length,
      total_achievements: catalog.length, total_lessons: totalLessons,
      completion_percent: totalLessons ? pythonRound(completed.length / totalLessons * 100) : 0,
      quiz_count: Object.keys(resultMap).filter((id) => availableIds.has(id)).length,
      total_quizzes: available.length, quiz_attempt_count: attempts.filter((item) => availableIds.has(item.quiz_id)).length,
      average_quiz_score: bestPercentages.length ? pythonRound(bestPercentages.reduce((sum, value) => sum + value, 0) / bestPercentages.length) : null,
      quiz_recommendations: recommendations, challenge_count: solved.size, total_challenges: Object.keys(challengeData).length,
      best_streak: Number(user.best_streak || 0), active_days_7: [...weekly.values()].filter((item) => item.activities).length,
      weekly_activity: weeklyActivity,
    }, { headers: { 'Cache-Control': 'private, no-store' } });
    return applyAuthRefresh(request, response, auth);
  } catch (error) {
    if (error?.status) return authError(error, request);
    return authJsonError(request, 503, 'The service is temporarily unavailable. Please try again shortly.');
  }
}
