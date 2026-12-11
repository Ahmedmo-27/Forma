/** Helpers for the Expiring Soon page (SalesExpiring.jsx). */

export const EXPIRY_WINDOW_DAYS = 30;
// API page cap; stays under the >= 1000 bulk-search path.
export const FETCH_LIMIT = 500;
// Ceiling on pages fetched (5,000 members); past it the page says how many it shows.
export const MAX_PAGES = 10;

const DAY_MS = 86400000;

/** The subscription the server filter matched: the last one, unless refunded or cancelled. */
export function lastOpenSubscription(member) {
  const last = member?.subscriptions?.at?.(-1);
  if (!last || last.refunded || last.cancelled) return null;
  return last;
}

/** Whole calendar days from today until endDate; 0 means it ends today. */
export function daysLeft(endDate, now = new Date()) {
  if (!endDate) return null;
  const end = new Date(endDate);
  if (Number.isNaN(end.getTime())) return null;
  const startOfToday = new Date(now);
  startOfToday.setHours(0, 0, 0, 0);
  const startOfEndDay = new Date(end);
  startOfEndDay.setHours(0, 0, 0, 0);
  return Math.max(0, Math.round((startOfEndDay - startOfToday) / DAY_MS));
}

/** Soonest expiry first; members without a usable end date go last. */
export function sortBySoonestExpiry(members = []) {
  const endOf = (m) => {
    const t = new Date(lastOpenSubscription(m)?.endDate ?? NaN).getTime();
    return Number.isFinite(t) ? t : Infinity;
  };
  return [...members].sort((a, b) => endOf(a) - endOf(b));
}
