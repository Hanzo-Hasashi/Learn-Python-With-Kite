import { authJson, applyAuthRefresh, authError, currentUser } from '../../../../../lib/auth.js';
import { db } from '../../../../../lib/db.js';
import { challengeData, challengeMetadata, lessonRows, moduleIsLocked } from '../../../../../lib/curriculum.js';
import { hasAuthCredential } from '../../../../../lib/request-auth.js';
import { earnedAchievementIds, notifyNewAchievements } from '../../../../../lib/achievements.js';
import { PAYMENTS_ENABLED } from '../../../../../lib/features.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 30;

function currentStreak(profile, now) {
  if (!profile.last_active) return 1;
  const previous = new Date(profile.last_active).toISOString().slice(0, 10);
  const today = now.toISOString().slice(0, 10);
  const yesterday = new Date(now.getTime() - 86400000).toISOString().slice(0, 10);
  if (previous === today) return Number(profile.streak || 0);
  return previous === yesterday ? Number(profile.streak || 0) + 1 : 1;
}

export async function POST(request, { params }) {
  let auth = null;
  if (hasAuthCredential(request)) {
    try { auth = await currentUser(request, { write: true }); }
    catch (error) { if (error?.status !== 401) return authError(error, request); }
  }
  let body;
  try { body = await request.json(); }
  catch { return authJson(request, { detail: 'Please check the submitted details and try again.' }, { status: 422 }); }
  const { challengeId } = await params;
  const challenge = challengeData[challengeId];
  const metadata = challengeMetadata.find((item) => item.id === challengeId);
  if (!challenge || !metadata) return authJson(request, { detail: 'Challenge not found.' }, { status: 404 });
  if (!Array.isArray(body?.results) || body.results.length !== challenge.tests.length
      || body.results.some((item) => !item || typeof item.stdout !== 'string' || item.stdout.length > 20_000
        || typeof item.stderr !== 'string' || item.stderr.length > 20_000
        || !(item.error === null || typeof item.error === 'string') || item.error?.length > 2_000)) {
    return authJson(request, { detail: 'Please check the submitted details and try again.' }, { status: 422 });
  }
  const sql = auth ? db() : null;
  try {
    const lessons = auth ? await sql`select id, premium from lessons` : lessonRows;
    const entitled = PAYMENTS_ENABLED && auth ? await sql`select 1 from subscriptions where user_id = ${auth.user.id}
      and state in ('SUBSCRIPTION_STATE_ACTIVE', 'SUBSCRIPTION_STATE_IN_GRACE_PERIOD', 'SUBSCRIPTION_STATE_CANCELED')
      and expires_at > now() limit 1` : [];
    if (PAYMENTS_ENABLED && moduleIsLocked(metadata.module_id, lessons) && !entitled.length) {
      return authJson(request, { detail: 'This challenge is part of Kite Premium.' }, { status: 402 });
    }
    const results = challenge.tests.map(([, expected], index) => {
      const result = body.results[index];
      return { passed: result.error === null && result.stdout.trim() === expected,
        stdout: result.stdout, stderr: result.stderr, error: result.error };
    });
    const passed = results.every((item) => item.passed);
    let xpAwarded = 0;
    let totalXp = null;
    if (auth) {
      const [userResult] = await sql.begin(async (tx) => {
        const [profile] = await tx`select xp, streak, best_streak, last_active, settings from users where id = ${auth.user.id} for update`;
        const [alreadyDone] = await tx`select id from activity where user_id = ${auth.user.id}
          and kind = 'challenge' and item_id = ${challengeId} limit 1`;
        if (passed && !alreadyDone) {
          const earnedBefore = await earnedAchievementIds(tx, auth.user.id);
          xpAwarded = Number(challenge.xp || 0);
          const now = new Date();
          const previous = profile.last_active ? new Date(profile.last_active).toISOString().slice(0, 10) : null;
          const streak = currentStreak(profile, now);
          const total = Number(profile.xp || 0) + xpAwarded;
          await tx`update users set xp = ${total}, streak = ${streak}, best_streak = greatest(best_streak, ${streak}),
            last_active = case when ${previous === now.toISOString().slice(0, 10)} then last_active else now() end
            where id = ${auth.user.id}`;
          await tx`insert into activity (user_id, kind, item_id, xp, created_at)
            values (${auth.user.id}, 'challenge', ${challengeId}, ${xpAwarded}, now()) on conflict do nothing`;
          let notify = true;
          try {
            const settings = typeof profile.settings === 'string' ? JSON.parse(profile.settings || '{}') : profile.settings;
            notify = settings?.notifications !== false;
          } catch { /* Keep notifications enabled if stored preferences cannot be read. */ }
          if (notify) {
            await tx`insert into notifications (user_id, title, body, category, read, event_key, target_route, created_at)
              values (${auth.user.id}, 'Challenge completed', ${`You passed every test and earned ${xpAwarded} XP.`},
                'learning', false, ${'challenge-completed:' + challengeId}, 'challenge', now())
              on conflict (user_id, event_key) do nothing`;
            if ([3, 7, 12, 30].includes(streak) && previous !== now.toISOString().slice(0, 10)) {
              await tx`insert into notifications (user_id, title, body, category, read, event_key, target_route, created_at)
                values (${auth.user.id}, ${streak + '-day learning streak'}, ${'You learned on ' + streak + ' consecutive days. Keep it going!'},
                  'achievements', false, ${'streak-milestone:' + streak}, 'progress', now()) on conflict (user_id, event_key) do nothing`;
            }
          }
          await notifyNewAchievements(tx, auth.user.id, earnedBefore);
          return [{ xp: total }];
        }
        const [saved] = await tx`select xp from users where id = ${auth.user.id}`;
        return [saved];
      });
      totalXp = Number(userResult.xp || 0);
    }
    const response = Response.json({ passed, results, guest: !auth, xp_awarded: xpAwarded, total_xp: totalXp },
      { headers: { 'Cache-Control': 'private, no-store' } });
    return applyAuthRefresh(request, response, auth);
  } catch (error) {
    if (error?.status) return authError(error, request);
    return authJson(request, { detail: 'The service is temporarily unavailable. Please try again shortly.' }, { status: 503 });
  }
}
