/**
 * Shared state for the App notifications tracker: which send to follow, when
 * the gym may send again, and whether the tracker is minimized or closed.
 * Kept in localStorage so it survives page changes and reloads, and other
 * tabs follow along through the "storage" event.
 */
import { useEffect, useState, useSyncExternalStore } from 'react';

const KEY = 'forma.pushTracker';
const EVENT = 'forma:push-tracker';
const EMPTY = null;

let cachedRaw;
let cached = EMPTY;

function read() {
  let raw = null;
  try { raw = window.localStorage.getItem(KEY); } catch { /* storage blocked */ }
  if (raw === cachedRaw) return cached;
  cachedRaw = raw;
  try { cached = raw ? JSON.parse(raw) : EMPTY; } catch { cached = EMPTY; }
  return cached;
}

function write(next) {
  try {
    if (next) window.localStorage.setItem(KEY, JSON.stringify(next));
    else window.localStorage.removeItem(KEY);
  } catch { /* storage blocked: the tracker just won't persist */ }
  window.dispatchEvent(new Event(EVENT));
}

function subscribe(onChange) {
  const onStorage = (e) => { if (e.key === KEY) onChange(); };
  window.addEventListener(EVENT, onChange);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(EVENT, onChange);
    window.removeEventListener('storage', onStorage);
  };
}

/** Server time → this browser's clock, so a wrong PC clock does not shorten or stretch the cooldown. */
export function toLocalTime(serverIso, serverNowIso) {
  if (!serverIso) return null;
  const skew = serverNowIso ? Date.now() - new Date(serverNowIso).getTime() : 0;
  return new Date(serverIso).getTime() + skew;
}

/**
 * Follow a send. A new send opens the tracker; the same send keeps the
 * person's minimize/close choice and only refreshes its numbers.
 */
export function trackSend({ notification, cooldownUntil }) {
  if (!notification?._id) return;
  const current = read();
  const same = current?.id === notification._id;
  write({
    id: notification._id,
    notification,
    cooldownUntil: cooldownUntil ?? null,
    minimized: same ? Boolean(current.minimized) : false,
    closed: same ? Boolean(current.closed) : false,
  });
}

export function updateTracker(patch) {
  const current = read();
  if (current) write({ ...current, ...patch });
}

export function clearTracker() {
  write(null);
}

export function usePushTracker() {
  return useSyncExternalStore(subscribe, read, () => EMPTY);
}

/** Milliseconds left until `untilMs`, ticking every second; 0 once passed. */
export function useCountdown(untilMs) {
  const [now, setNow] = useState(() => Date.now());
  const left = untilMs ? Math.max(0, untilMs - now) : 0;
  useEffect(() => { setNow(Date.now()); }, [untilMs]);
  useEffect(() => {
    if (!left) return undefined;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [left > 0]); // eslint-disable-line react-hooks/exhaustive-deps
  return left;
}

/** 7:05 */
export function formatCountdown(ms) {
  const total = Math.ceil(ms / 1000);
  const m = Math.floor(total / 60);
  const s = String(total % 60).padStart(2, '0');
  return `${m}:${s}`;
}
