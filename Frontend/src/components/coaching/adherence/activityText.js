import { daysBetween } from '../../../lib/adherence';

/** "Today", "Yesterday", "3 days ago" or "None" for a last-activity day. */
export function activityText(lastActivity, today, t) {
  if (!lastActivity) return t('Nothing logged yet');
  const days = daysBetween(lastActivity, today);
  if (days <= 0) return t('Today');
  if (days === 1) return t('Yesterday');
  return t('{count} days ago', { count: days });
}
