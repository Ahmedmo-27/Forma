import { getActiveLanguage, hasTranslation, translate, tr } from "../i18n/translate";
import { ERROR_MESSAGES } from "./errorCatalog";

const GENERIC = tr("You do not have the required permissions to access this feature.");

// Server texts that name a route or role instead of the reason: not for people.
const TECHNICAL = [
  /^User role .* is not authorized/i,
  /^Not authorized\.?$/i,
  /^Forbidden\.?$/i,
  /^Access denied\.?$/i,
];

/**
 * What the Permission Denied pop-up says: the server's reason ("Only the owner
 * can manage locations") when it is written for people and reads in the active
 * language, otherwise the general sentence. The raw text stays in the pop-up's
 * technical details either way.
 */
export function forbiddenMessage(error, lang = getActiveLanguage()) {
  const data = error?.raw?.response?.data;
  // The server's own English text: `error.message` may already be translated.
  const reason = String(data?.error?.message || data?.message || "").trim();
  if (!reason || TECHNICAL.some((re) => re.test(reason)) || !hasTranslation(lang, reason)) {
    return translate(lang, GENERIC);
  }
  return translate(lang, reason);
}

/** 403 with no special meaning: a role, feature, branch or owner-only rule. */
export function isPlainRefusal(normalized) {
  if (normalized?.status !== 403) return false;
  const code = normalized.code;
  return code === "AUTH_FORBIDDEN" || !ERROR_MESSAGES[code];
}
