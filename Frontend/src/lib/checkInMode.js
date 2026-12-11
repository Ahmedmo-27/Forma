/** Roles that may switch a branch between QR check-in and physical access cards. */
export const CHECKIN_MODE_EDIT_ROLES = ['Owner', 'General Manager'];

export function canEditCheckInMode(user) {
  return CHECKIN_MODE_EDIT_ROLES.includes(user?.role);
}

const asMode = (value) => (value === 'ACCESS_CARD' ? 'ACCESS_CARD' : value === 'QR' ? 'QR' : null);

/** The gym default the API sent with this branch (QR when missing). */
export function defaultModeOf(location) {
  return asMode(location?.defaultCheckInMode) || 'QR';
}

/** The branch's own pick, or null when it follows the gym default. */
export function overrideModeOf(location) {
  if (!location) return null;
  if ('checkInModeOverride' in location) return asMode(location.checkInModeOverride);
  return asMode(location.checkInMode);
}

/** The mode the branch really checks in with. */
export function effectiveModeOf(location) {
  return overrideModeOf(location) || asMode(location?.checkInMode) || defaultModeOf(location);
}

/** What the branch switch shows as picked: 'DEFAULT', 'QR' or 'ACCESS_CARD'. */
export function branchModeChoice(location) {
  return overrideModeOf(location) || 'DEFAULT';
}

export function checkInModeLabel(mode) {
  return mode === 'ACCESS_CARD' ? 'Access card' : 'QR check-in';
}
