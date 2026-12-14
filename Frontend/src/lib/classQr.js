/** Query key the class QR URL carries; the member portal reads it on load. */
export const CLASS_QR_PARAM = 'classCheckIn';
const PENDING_KEY = 'ff_pending_class_checkin';

/** What the class QR encodes: a member-portal URL, so a phone camera opens the portal. */
export function classQrUrl(token) {
  return `${window.location.origin}/member?${CLASS_QR_PARAM}=${encodeURIComponent(token)}`;
}

/** Pull the token out of a scanned class QR, or '' when it isn't one. */
export function classQrToken(raw) {
  const str = String(raw || '').trim();
  const match = str.match(new RegExp(`[?&](?:${CLASS_QR_PARAM}|t)=([^&#\\s]+)`));
  return match ? decodeURIComponent(match[1]) : '';
}

// Kept across the sign-in page when a signed-out member scans with the phone camera.
export function stashPendingClassCheckIn(token) {
  try { sessionStorage.setItem(PENDING_KEY, token); } catch { /* private mode */ }
}
export function takePendingClassCheckIn() {
  try {
    const token = sessionStorage.getItem(PENDING_KEY);
    sessionStorage.removeItem(PENDING_KEY);
    return token || '';
  } catch {
    return '';
  }
}
