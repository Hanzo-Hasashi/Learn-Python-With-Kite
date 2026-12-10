import test from 'node:test';
import assert from 'node:assert/strict';
import { notificationDateKey, notificationSettingsEnabled, shouldSendDailyReminder } from '../web/lib/notifications.mjs';

test('notification preference defaults to enabled and honors opt-out', () => {
  assert.equal(notificationSettingsEnabled(null), true);
  assert.equal(notificationSettingsEnabled('not-json'), true);
  assert.equal(notificationSettingsEnabled('{"notifications":false}'), false);
  assert.equal(notificationSettingsEnabled({ notifications: true }), true);
});

test('daily reminders are due only after a prior day of inactivity', () => {
  const now = new Date('2026-12-10T12:00:00.000Z');
  assert.equal(notificationDateKey(now), '2026-12-10');
  assert.equal(shouldSendDailyReminder(null, now), false);
  assert.equal(shouldSendDailyReminder('2026-12-10T08:00:00.000Z', now), false);
  assert.equal(shouldSendDailyReminder('2026-12-09T23:59:00.000Z', now), true);
});
