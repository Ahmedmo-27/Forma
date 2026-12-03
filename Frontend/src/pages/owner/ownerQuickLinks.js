import { hasAccess } from '../../lib/access.js';
import { routeFeatureAllowed } from '../../lib/canSeeRoute.js';

/**
 * Owner dashboard quick links. Each entry needs both:
 * - the person's access key(s) for that feature
 * - the gym plan feature that unlocks the destination route
 *
 * Transfer goes to quick-transfer (not /tasks) so "members" alone cannot surface it.
 */
export const OWNER_QUICK_LINK_DEFS = [
  { key: 'executive', to: '/reports/executive', access: ['reports', 'owner_dashboard'] },
  { key: 'members', to: '/members', access: 'members' },
  { key: 'sales_dashboard', to: '/sales/dashboard', access: 'sales_dashboard' },
  { key: 'packages', to: '/sales/packages', access: ['packages', 'packages_create', 'packages_update', 'packages_delete'] },
  { key: 'transfer', to: '/management/quick-transfer', access: ['transfer', 'coach_transfer'] },
  { key: 'contracts', to: '/accounting/contract-history', access: 'contracts' },
  { key: 'revenue', to: '/sales/targets', access: 'targets' },
  { key: 'package_requests', to: '/accounting/package-requests', access: 'package_approvals' },
  { key: 'check_in', to: '/checkin', access: 'check_in' },
  { key: 'role_access', to: '/owner/access', access: 'access_control' },
];

/** True when this person may see a quick link (access key + plan feature). */
export function canShowOwnerQuickLink(user, hasFeature, link) {
  if (!user || !link) return false;
  return hasAccess(user, link.access) && routeFeatureAllowed(hasFeature, link.to);
}

/** Quick-link defs visible for this user and gym plan. */
export function visibleOwnerQuickLinks(user, hasFeature, defs = OWNER_QUICK_LINK_DEFS) {
  return defs.filter((link) => canShowOwnerQuickLink(user, hasFeature, link));
}
