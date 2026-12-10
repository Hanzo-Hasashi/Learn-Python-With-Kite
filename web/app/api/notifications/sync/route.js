import { applyAuthRefresh, authError, currentUser } from '../../../../lib/auth.js';
import { db } from '../../../../lib/db.js';
import announcements from '../../../../data/announcements.json';
import { notificationDateKey, notificationSettingsEnabled, shouldSendDailyReminder } from '../../../../lib/notifications.mjs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function deliverOnce(tx, userId, notice) {
  const [delivery] = await tx`insert into notification_deliveries (user_id, event_key, delivered_at)
    values (${userId}, ${notice.eventKey}, now()) on conflict (user_id, event_key) do nothing returning event_key`;
  if (!delivery) return;
  await tx`insert into notifications (user_id, title, body, category, read, event_key, target_route, created_at)
    values (${userId}, ${notice.title}, ${notice.body}, ${notice.category}, false,
      ${notice.eventKey}, ${notice.targetRoute}, now()) on conflict (user_id, event_key) do nothing`;
}

export async function POST(request) {
  try {
    const auth = await currentUser(request, { write: true });
    const { user } = auth;
    const count = await db().begin(async (tx) => {
      const [profile] = await tx`select settings, last_active from users where id = ${user.id} for update`;
      if (notificationSettingsEnabled(profile?.settings)) {
        for (const announcement of announcements) {
          await deliverOnce(tx, user.id, {
            eventKey: `announcement:${announcement.id}`,
            title: announcement.title,
            body: announcement.body,
            category: 'updates',
            targetRoute: announcement.target_route,
          });
        }
        const now = new Date();
        if (shouldSendDailyReminder(profile?.last_active, now)) {
          const day = notificationDateKey(now);
          await deliverOnce(tx, user.id, {
            eventKey: `daily-reminder:${day}`,
            title: 'Your daily Python practice',
            body: 'A short practice session today keeps your skills moving. Pick up where you left off.',
            category: 'reminders',
            targetRoute: 'learn',
          });
        }
      }
      const [unread] = await tx`select count(*)::int as count from notifications
        where user_id = ${user.id} and read = false`;
      return Number(unread?.count || 0);
    });
    const response = Response.json({ count }, { headers: { 'Cache-Control': 'private, no-store' } });
    return applyAuthRefresh(request, response, auth);
  } catch (error) { return authError(error, request); }
}
