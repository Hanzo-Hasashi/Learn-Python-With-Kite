import { applyAuthRefresh, authError, currentUser } from '../../../../../lib/auth.js';
import { db } from '../../../../../lib/db.js';
import { earnedAchievementIds, notifyNewAchievements } from '../../../../../lib/achievements.js';
import { PAYMENTS_ENABLED } from '../../../../../lib/features.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request, { params }) {
  try {
    const auth = await currentUser(request, { write: true });
    const { user } = auth;
    const { lessonId } = await params;
    const sql = db();
    const result = await sql.begin(async (tx) => {
      const [lesson] = await tx`select id, title, premium, xp_reward from lessons where id = ${lessonId} limit 1`;
      if (!lesson) return { status: 404, body: { detail: 'Lesson not found.' } };
      const [entitlement] = PAYMENTS_ENABLED && lesson.premium ? await tx`select 1 from subscriptions where user_id = ${user.id}
        and state in ('SUBSCRIPTION_STATE_ACTIVE', 'SUBSCRIPTION_STATE_IN_GRACE_PERIOD', 'SUBSCRIPTION_STATE_CANCELED')
        and expires_at > now() limit 1` : [null];
      if (PAYMENTS_ENABLED && lesson.premium && !entitlement) {
        return { status: 402, body: { detail: 'This lesson is part of Kite Premium.' } };
      }
      const [profile] = await tx`select xp, streak, best_streak, last_active, settings
        from users where id = ${user.id} for update`;
      const [existing] = await tx`select completed, score from lesson_progress
        where user_id = ${user.id} and lesson_id = ${lessonId} for update`;
      if (!existing?.completed) {
        const earnedBefore = await earnedAchievementIds(tx, user.id);
        await tx`insert into lesson_progress (user_id, lesson_id, completed, score, updated_at)
          values (${user.id}, ${lessonId}, true, 100, now())
          on conflict (user_id, lesson_id) do update set completed = true,
            score = greatest(lesson_progress.score, 100), updated_at = now()`;
        const xp = Number(lesson.xp_reward || 0);
        const now = new Date();
        const previous = profile.last_active ? new Date(profile.last_active) : null;
        const today = now.toISOString().slice(0, 10);
        const yesterday = new Date(now.getTime() - 86400000).toISOString().slice(0, 10);
        const previousDay = previous?.toISOString().slice(0, 10);
        const streak = previousDay === today ? Number(profile.streak || 0)
          : previousDay === yesterday ? Number(profile.streak || 0) + 1 : 1;
        const bestStreak = Math.max(Number(profile.best_streak || 0), streak);
        await tx`update users set xp = xp + ${xp}, streak = ${streak}, best_streak = ${bestStreak},
          last_active = case when ${previousDay === today} then last_active else now() end
          where id = ${user.id}`;
        await tx`insert into activity (user_id, kind, item_id, xp, created_at)
          values (${user.id}, 'lesson', ${lessonId}, ${xp}, now())`;
        let notificationsEnabled = true;
        try {
          const settings = typeof profile.settings === 'string' ? JSON.parse(profile.settings || '{}') : profile.settings;
          notificationsEnabled = settings?.notifications !== false;
        } catch { /* Keep notifications enabled when stored settings cannot be parsed. */ }
        if (notificationsEnabled) {
          await tx`insert into notifications (user_id, title, body, category, read, event_key, target_route, created_at)
            values (${user.id}, ${'Lesson completed: ' + lesson.title}, ${'You earned ' + xp + ' XP. Your learning progress has been updated.'},
              'learning', false, ${'lesson-completed:' + lessonId}, 'learn', now()) on conflict (user_id, event_key) do nothing`;
          if ([3, 7, 12, 30].includes(streak)) {
            await tx`insert into notifications (user_id, title, body, category, read, event_key, target_route, created_at)
              values (${user.id}, ${streak + '-day learning streak'}, ${'You learned on ' + streak + ' consecutive days. Keep it going!'},
                'achievements', false, ${'streak-milestone:' + streak}, 'progress', now()) on conflict (user_id, event_key) do nothing`;
          }
        }
        await notifyNewAchievements(tx, user.id, earnedBefore);
      }
      const [updated] = await tx`select xp, streak, last_active from users where id = ${user.id}`;
      let streak = Number(updated.streak || 0);
      if (!updated.last_active || new Date(updated.last_active).toISOString().slice(0, 10) < new Date(Date.now() - 86400000).toISOString().slice(0, 10)) streak = 0;
      return { status: 200, body: { completed: true, xp: Number(updated.xp), streak } };
    });
    const response = Response.json(result.body, { status: result.status, headers: { 'Cache-Control': 'private, no-store' } });
    return applyAuthRefresh(request, response, auth);
  } catch (error) { return authError(error, request); }
}
