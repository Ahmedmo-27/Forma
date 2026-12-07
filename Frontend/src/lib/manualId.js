/**
 * Parse an optional hand-entered id (System ID "S120" / Member ID "M120" or plain "120").
 * Blank → { value: null } meaning "assign automatically (from 500)".
 * Any other whole number 1–99,999,999 is allowed, including ones below 500.
 */
export function parseManualId(raw, prefix = '') {
  let text = String(raw ?? '').trim();
  if (prefix && text.toLowerCase().startsWith(prefix.toLowerCase())) {
    text = text.slice(prefix.length).trim();
  }
  if (!text) return { value: null, valid: true };
  if (!/^[1-9]\d{0,7}$/.test(text)) return { value: null, valid: false };
  return { value: Number(text), valid: true };
}
