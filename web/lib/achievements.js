import { challengeData } from './curriculum.js';

function currentStreak(profile) {
  if (!profile?.last_active) return 0;
  const last = new Date(profile.last_active);
  const yesterday = new Date();
  yesterday.setUTCDate(yesterday.getUTCDate() - 1);
  const startYesterday = Date.UTC(yesterday.getUTCFullYear(), yesterday.getUTCMonth(), yesterday.getUTCDate());
  return last.getTime() < startYesterday ? 0 : Number(profile.streak || 0);
}

export async function earnedAchievementIds(tx, userId) {
  const [profile] = await tx`select id, streak, last_active from users where id = ${userId}`;
  if (!profile) return new Set();
  const [lessons, completedRows, challengeRows, quizResults, fixedErrors, weeklyRows] = await Promise.all([
    tx`select id from lessons`,
    tx`select lesson_id from lesson_progress where user_id = ${userId} and completed = true`,
    tx`select distinct item_id from activity where user_id = ${userId} and kind = 'challenge'`,
    tx`select quiz_id, best_score, total_questions from quiz_results where user_id = ${userId}`,
    tx`select count(*)::int as count from playground_errors where user_id = ${userId} and fixed_at is not null`,
    tx`select u.id, u.created_at, coalesce(sum(a.xp), 0)::int as weekly_xp
       from users u left join activity a on a.user_id = u.id and a.created_at >= now() - interval '7 days'
       group by u.id, u.created_at`,
  ]);
  const completed = new Set(completedRows.map((row) => row.lesson_id));
  const solved = new Set(challengeRows.map((row) => row.item_id));
  const weekly = weeklyRows.map((row) => ({ ...row, weekly_xp: Number(row.weekly_xp || 0) }))
    .sort((a, b) => b.weekly_xp - a.weekly_xp || new Date(a.created_at) - new Date(b.created_at)
      || Number(a.id) - Number(b.id));
  const rank = weekly.findIndex((row) => Number(row.id) === Number(userId)) + 1;
  const finalResult = quizResults.find((row) => row.quiz_id === 'python-final-assessment');
  const criteria = [
    ['first-lesson', completed.size > 0],
    ['quiz-master', quizResults.some((row) => row.total_questions && row.best_score / row.total_questions >= 0.8)],
    ['coding-star', solved.size > 0],
    ['python-pro', lessons.length > 0 && lessons.every((row) => completed.has(row.id))
      && Object.keys(challengeData).length > 0 && Object.keys(challengeData).every((id) => solved.has(id))],
    ['12-day-streak', currentStreak(profile) >= 12],
    ['bug-hunter', Number(fixedErrors[0]?.count || 0) >= 10],
    ['top-10', (weekly.find((row) => Number(row.id) === Number(userId))?.weekly_xp || 0) > 0
      && rank > 0 && rank <= 10],
    ['certified', Boolean(finalResult?.total_questions
      && finalResult.best_score / finalResult.total_questions >= 0.8)],
  ];
  return new Set(criteria.filter(([, earned]) => earned).map(([id]) => id));
}

export async function notifyNewAchievements(tx, userId, before) {
  if (!(before instanceof Set)) return;
  const [user] = await tx`select settings from users where id = ${userId}`;
  let notificationsEnabled = true;
  try {
    const settings = typeof user?.settings === 'string' ? JSON.parse(user.settings || '{}') : user?.settings;
    notificationsEnabled = settings?.notifications !== false;
  } catch { /* Match existing behavior: keep notifications enabled for malformed settings. */ }
  if (!notificationsEnabled) return;
  const after = await earnedAchievementIds(tx, userId);
  const descriptions = new Map([
    ['first-lesson', ['First Lesson', 'Complete a lesson.']],
    ['quiz-master', ['Quiz Master', 'Score at least 80% on a quiz.']],
    ['coding-star', ['Coding Star', 'Pass a coding challenge.']],
    ['python-pro', ['Python Pro', 'Complete every published lesson and challenge.']],
    ['12-day-streak', ['12-Day Streak', 'Maintain a 12-day learning streak.']],
    ['bug-hunter', ['Bug Hunter', 'Fix ten Playground errors.']],
    ['top-10', ['Top 10', 'Rank in the top ten for weekly XP.']],
    ['certified', ['Certified', 'Pass the comprehensive final assessment.']],
  ]);
  const newlyEarned = [...after].filter((id) => !before.has(id));
  for (const id of newlyEarned) {
    const [name, description] = descriptions.get(id) || [];
    if (!name) continue;
    await tx`insert into notifications (user_id, title, body, category, read, event_key, target_route, created_at)
      values (${userId}, ${'Achievement unlocked: ' + name}, ${description}, 'achievements', false,
        ${'achievement:' + id}, 'progress', now()) on conflict (user_id, event_key) do nothing`;
  }
}
