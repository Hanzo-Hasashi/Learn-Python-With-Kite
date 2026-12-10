export function notificationSettingsEnabled(value) {
  let settings = value;
  try {
    if (typeof value === 'string') settings = JSON.parse(value || '{}');
  } catch {
    return true;
  }
  return settings?.notifications !== false;
}

export function notificationDateKey(value = new Date()) {
  return new Date(value).toISOString().slice(0, 10);
}

export function shouldSendDailyReminder(lastActive, now = new Date()) {
  return Boolean(lastActive && notificationDateKey(lastActive) !== notificationDateKey(now));
}
