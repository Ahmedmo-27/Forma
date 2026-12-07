/**
 * Which tabs the member portal shows, worked out from the server's app config
 * (GET /member-portal/me → appConfig). The server already combines what Forma
 * granted with what the gym owner switched on; this only maps it to tabs.
 *
 * Module tabs (catalog → Shop and Schedule, ...) are added here as each phase
 * ships its screen. A module that is on but has no screen yet shows nothing.
 */

/**
 * Module → tab ids, only for modules whose screens exist in this build.
 * A tab can also need something the gym type offers (see TAB_NEEDS).
 */
export const MODULE_TABS = Object.freeze({
  catalog: ['shop', 'schedule'],
  // booking: makes 'schedule' bookable (Phase 3)
  // purchases / requests: 'orders',
});

/** Tabs that only make sense when the gym type has the thing they show. */
const TAB_NEEDS = Object.freeze({
  schedule: (catalog) => catalog?.hasSchedule !== false,
});

export function viewerOf(data) {
  return data?.member?.viewer === 'guest' || data?.appConfig?.viewer === 'guest' ? 'guest' : 'member';
}

/** Ordered tab ids for this viewer. Always ends with "account". */
export function memberPortalTabIds(data) {
  const viewer = viewerOf(data);
  const config = data?.appConfig || {};
  const modules = config.modules || {};
  const ids = ['overview'];
  for (const [module, tabIds] of Object.entries(MODULE_TABS)) {
    if (modules[module] !== true) continue;
    for (const tabId of tabIds) {
      const needs = TAB_NEEDS[tabId];
      if (needs && !needs(config.catalog)) continue;
      if (!ids.includes(tabId)) ids.push(tabId);
    }
  }
  // Guests have no check-ins yet; visits are for members.
  if (viewer === 'member') ids.push('visits');
  ids.push('account');
  return ids;
}
