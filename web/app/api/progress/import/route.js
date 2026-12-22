import { createHash } from 'node:crypto';
import { authJson, applyAuthRefresh, authError, currentUser } from '../../../../lib/auth.js';
import { db } from '../../../../lib/db.js';
import { earnedAchievementIds, notifyNewAchievements } from '../../../../lib/achievements.js';
import { PAYMENTS_ENABLED } from '../../../../lib/features.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request) {
  try {
    const auth = await currentUser(request, { write: true });
    const body = await request.json();
    const completedInput = body?.completed_lessons ?? [];
    const startedInput = body?.started_lessons ?? [];
    if (!Array.isArray(completedInput) || !Array.isArray(startedInput)
        || completedInput.length > 100 || startedInput.length > 100
        || [...completedInput, ...startedInput].some((id) => typeof id !== 'string')) {
      return authJson(request, { detail: 'Please check the submitted details and try again.' }, { status: 422 });
    }
    const completed = new Set(completedInput);
    const started = new Set(startedInput.filter((id) => !completed.has(id)));
    const requested = new Set([...completed, ...started]);
    if ([...requested].some((id) => !id || id.length > 60)) {
      return authJson(request, { detail: 'Guest progress contains an invalid lesson ID.' }, { status: 400 });
    }
    const result = await db().begin(async (tx) => {
      const rows = requested.size ? await tx`select id, premium, xp_reward, order_num from lessons` : [];
      const lessonMap = new Map(rows.filter((item) => requested.has(item.id)).map((item) => [item.id, item]));
      if ([...requested].some((id) => !lessonMap.has(id))) {
        return { status: 404, body: { detail: 'Guest progress includes an unknown lesson.' } };
      }
      if (PAYMENTS_ENABLED && [...requested].some((id) => lessonMap.get(id).premium)) {
        return { status: 402, body: { detail: 'Only free lesson progress can be imported.' } };
      }
      const [profile] = await tx`select xp, streak, best_streak, last_active, settings from users where id = ${auth.user.id} for update`;
      const earnedBefore = requested.size ? await earnedAchievementIds(tx, auth.user.id) : new Set();
      const current = requested.size ? await tx`select lesson_id, completed from lesson_progress where user_id = ${auth.user.id}` : [];
      const currentMap = new Map(current.map((item) => [item.lesson_id, item]));
      let importedStarted = 0;
      let importedCompleted = 0;
      let xpAwarded = 0;
      const importedIds = [];
      const ordered = [...lessonMap.values()].sort((a, b) => Number(a.order_num) - Number(b.order_num));
      for (const lesson of ordered) {
        const old = currentMap.get(lesson.id);
        if (completed.has(lesson.id) && !old?.completed) {
          await tx`insert into lesson_progress (user_id, lesson_id, completed, score, updated_at)
            values (${auth.user.id}, ${lesson.id}, true, 100, now())
            on conflict (user_id, lesson_id) do update set completed = true,
              score = greatest(lesson_progress.score, 100), updated_at = now()`;
          const xp = Number(lesson.xp_reward || 0);
          xpAwarded += xp;
          importedCompleted += 1;
          importedIds.push(lesson.id);
          await tx`insert into activity (user_id, kind, item_id, xp, created_at)
            values (${auth.user.id}, 'lesson', ${lesson.id}, ${xp}, now()) on conflict do nothing`;
        } else if (started.has(lesson.id) && !old) {
          await tx`insert into lesson_progress (user_id, lesson_id, completed, score, updated_at)
            values (${auth.user.id}, ${lesson.id}, false, 0, now()) on conflict do nothing`;
          importedStarted += 1;
          importedIds.push(lesson.id);
        }
      }
      let streak = Number(profile.streak || 0);
      if (xpAwarded) {
        const now = new Date();
        const today = now.toISOString().slice(0, 10);
        const previous = profile.last_active ? new Date(profile.last_active).toISOString().slice(0, 10) : null;
        const yesterday = new Date(now.getTime() - 86400000).toISOString().slice(0, 10);
        streak = previous === today ? streak : previous === yesterday ? streak + 1 : 1;
        await tx`update users set xp = xp + ${xpAwarded}, streak = ${streak},
          best_streak = greatest(best_streak, ${streak}),
          last_active = case when ${previous === today} then last_active else now() end where id = ${auth.user.id}`;
      }
      let notificationsEnabled = true;
      try {
        const settings = typeof profile.settings === 'string' ? JSON.parse(profile.settings || '{}') : profile.settings;
        notificationsEnabled = settings?.notifications !== false;
      } catch { /* Keep notifications enabled if the stored preference is malformed. */ }
      if (importedIds.length && notificationsEnabled) {
        const importKey = createHash('sha256').update([...importedIds].sort().join(',')).digest('hex').slice(0, 32);
        const bodyText = `${importedCompleted} completed and ${importedStarted} started free lessons transferred to your account.${xpAwarded ? ` You earned ${xpAwarded} XP.` : ''}`;
        await tx`insert into notifications (user_id, title, body, category, read, event_key, target_route, created_at)
          values (${auth.user.id}, 'Guest progress synced', ${bodyText}, 'learning', false,
            ${'guest-progress-import:' + importKey}, 'learn', now()) on conflict (user_id, event_key) do nothing`;
        await notifyNewAchievements(tx, auth.user.id, earnedBefore);
      }
      const [updated] = await tx`select xp from users where id = ${auth.user.id}`;
      return { status: 200, body: { imported_started: importedStarted,
        imported_completed: importedCompleted, xp_awarded: xpAwarded, total_xp: Number(updated.xp) } };
    });
    const response = Response.json(result.body, { status: result.status, headers: { 'Cache-Control': 'private, no-store' } });
    return applyAuthRefresh(request, response, auth);
  } catch (error) { return authError(error, request); }
}
