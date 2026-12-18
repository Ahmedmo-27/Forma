export const REMINDER_TOAST = 'follow-up-reminder';
const SHOWN_KEY = 'forma.followUpReminder';
const FRESH_MS = 12 * 60 * 60 * 1000;

/** The newest unread follow-up reminder of the day, once per browser. Older ones stay in the bell. */
export function nextReminder(notifications, now = Date.now()) {
  const latest = notifications.find((n) => n.type === 'lead_followups_due');
  if (!latest || latest.read || now - new Date(latest.createdAt).getTime() > FRESH_MS) return null;
  try {
    if (localStorage.getItem(SHOWN_KEY) === latest._id) return null;
    localStorage.setItem(SHOWN_KEY, latest._id);
  } catch { /* storage blocked: show it anyway */ }
  return latest;
}
