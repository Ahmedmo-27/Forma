import { canSeeRoute } from './canSeeRoute.js';
import { ANALYTICS_ROLES } from './routeAccess.js';

/** Hub path for the Reports page. */
export const REPORTS_HUB_PATH = '/reports';

/**
 * Report (and related) destinations linked from the Reports hub.
 * Keep card order aligned with pages/Reports.jsx.
 */
export const REPORT_HUB_PATHS = [
  '/reports/executive',
  '/reports/churn',
  '/reports/forecast',
  '/reports/cohorts',
  '/reports/attendance',
  '/reports/funnel',
  '/reports/guests',
  '/reports/expired',
  '/reports/pt',
  '/sales/targets',
  '/sales/import',
  '/reports/imported',
];

/** Access keys that unlock the Reports hub (sidebar + /reports route). */
export const REPORTS_ACCESS_KEYS = ['reports', 'accounting_dashboard', 'targets', 'pt_report'];

/** True when this person may open the Reports hub under the current plan. */
export function hasReportsAccess(user, hasFeature = () => true) {
  return canSeeRoute(user, hasFeature, REPORTS_HUB_PATH);
}

/**
 * Paths the Reports hub should show as cards for this person.
 * Driven by the same route guards as PrivateRoute so cards and access stay aligned.
 */
export function reportCardsFor(user, hasFeature = () => true) {
  if (!user) return [];
  return REPORT_HUB_PATHS.filter((path) => canSeeRoute(user, hasFeature, path));
}

export function canSeeAnalyticsReports(user) {
  return ANALYTICS_ROLES.includes(user?.role);
}
