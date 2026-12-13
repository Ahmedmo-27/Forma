const ZONE = 'Africa/Cairo';

/** Cairo wall-clock parts of an instant, as numbers. */
function cairoParts(date) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(date);
  const get = (type) => Number(parts.find((p) => p.type === type)?.value);
  return { y: get('year'), m: get('month'), d: get('day'), h: get('hour'), min: get('minute'), s: get('second') };
}

const pad = (n) => String(n).padStart(2, '0');

/** Instant → "YYYY-MM-DDTHH:mm" in Cairo time, for <input type="datetime-local">. */
export function toCairoInputValue(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const p = cairoParts(date);
  return `${p.y}-${pad(p.m)}-${pad(p.d)}T${pad(p.h)}:${pad(p.min)}`;
}

/** "YYYY-MM-DDTHH:mm" read as Cairo time → Date (null when invalid). */
export function fromCairoInputValue(text) {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(String(text || ''));
  if (!match) return null;
  const [y, m, d, h, min] = match.slice(1).map(Number);
  const guess = Date.UTC(y, m - 1, d, h, min);
  const p = cairoParts(new Date(guess));
  const offset = Date.UTC(p.y, p.m - 1, p.d, p.h, p.min, p.s) - guess;
  return new Date(guess - offset);
}
