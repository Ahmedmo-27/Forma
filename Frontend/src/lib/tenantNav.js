import { hasAccess } from './access.js';
import { canSeeRoute, routeFeatureAllowed } from './canSeeRoute.js';
import { canShowLockedNavTarget } from './featureTrials.js';
import { hasManagementAccess, MANAGEMENT_ACCESS_KEYS } from './managementAccess.js';
import { hasReportsAccess, REPORTS_ACCESS_KEYS } from './reportsAccess.js';

export const NAV = {
  Receptionist:  [{ to: '/checkin', label: 'Check In', access: 'check_in' }, { to: '/members', label: 'Members', access: 'members' }, { to: '/maintenance', label: 'Maintenance', access: 'maintenance_checklist' }, { to: '/retail/pos', label: 'Bar & Shop', access: 'retail_pos' }, { to: '/sales/schedule', label: 'Schedule' }, { to: '/contacts', label: 'Contacts' }],
  Sales:         [{ to: '/sales/dashboard', label: 'Dashboard', access: 'sales_dashboard' }, { to: '/sales/members', label: 'Members', access: 'sales_members' }, { to: '/sales/pipeline', label: 'Pipeline', access: 'sales_members' }, { to: '/sales/expiring', label: 'Expiring Soon', access: 'sales_members' }, { to: '/tasks', label: 'Tasks', access: 'sales_members' }, { to: '/checkin', label: 'Check In', access: 'check_in' }, { to: '/inbox', label: 'Inbox', access: 'inbox_view' }, { to: '/reports', label: 'Reports', access: 'reports' }, { to: '/accounting/contract-history', label: 'Contracts', access: 'contracts' }, { to: '/sales/my-callcenter', label: 'Call Center', access: 'my_call_center' }, { to: '/sales/schedule', label: 'Schedule' }, { to: '/contacts', label: 'Contacts' }],
  'Sales Manager': [{ to: '/sales/dashboard', label: 'Dashboard', access: 'sales_dashboard' }, { to: '/members', label: 'Members', access: 'members' }, { to: '/sales/pipeline', label: 'Pipeline', access: 'sales_members' }, { to: '/sales/expiring', label: 'Expiring Soon', access: 'sales_members' }, { to: '/tasks', label: 'Tasks', access: 'members' }, { to: '/checkin', label: 'Check In', access: 'check_in' }, { to: '/inbox', label: 'Inbox', access: 'inbox_view' }, { to: '/reports', label: 'Reports', access: 'reports' }, { to: '/sales/schedule', label: 'Schedule' }, { to: '/management', label: 'Management', access: MANAGEMENT_ACCESS_KEYS }, { to: '/sales/callcenter', label: 'Call Center', access: 'manager_call_center' }, { to: '/contacts', label: 'Contacts' }],
  Owner:         [{ to: '/owner/dashboard', label: 'Dashboard', access: 'owner_dashboard' }, { to: '/members', label: 'Members', access: 'members' }, { to: '/sales/pipeline', label: 'Pipeline', access: 'sales_members' }, { to: '/tasks', label: 'Tasks', access: 'members' }, { to: '/checkin', label: 'Check In', access: 'check_in' }, { to: '/inbox', label: 'Inbox', access: 'inbox_view' }, { to: '/maintenance', label: 'Maintenance', access: 'maintenance_checklist' }, { to: '/retail/pos', label: 'Bar & Shop', access: 'retail_pos' }, { to: '/reports', label: 'Reports', access: 'reports' }, { to: '/sales/import', label: 'Import', access: 'import_members' }, { to: '/sales/schedule', label: 'Schedule' }, { to: '/management', label: 'Management', access: MANAGEMENT_ACCESS_KEYS }, { to: '/sales/callcenter', label: 'Call Center', access: 'manager_call_center' }, { to: '/owner/access', label: 'Access', access: 'access_control' }, { to: '/contacts', label: 'Contacts' }, { to: '/owner/settings', label: 'Settings', access: 'settings' }],
  'General Manager': [{ to: '/owner/dashboard', label: 'Dashboard', access: 'owner_dashboard' }, { to: '/members', label: 'Members', access: 'members' }, { to: '/sales/pipeline', label: 'Pipeline', access: 'sales_members' }, { to: '/tasks', label: 'Tasks', access: 'members' }, { to: '/checkin', label: 'Check In', access: 'check_in' }, { to: '/inbox', label: 'Inbox', access: 'inbox_view' }, { to: '/maintenance', label: 'Maintenance', access: 'maintenance_checklist' }, { to: '/retail/pos', label: 'Bar & Shop', access: 'retail_pos' }, { to: '/reports', label: 'Reports', access: 'reports' }, { to: '/sales/import', label: 'Import', access: 'import_members' }, { to: '/sales/schedule', label: 'Schedule' }, { to: '/management', label: 'Management', access: MANAGEMENT_ACCESS_KEYS }, { to: '/sales/callcenter', label: 'Call Center', access: 'manager_call_center' }, { to: '/owner/access', label: 'Access', access: 'access_control' }, { to: '/contacts', label: 'Contacts' }],
  Accountant:    [{ to: '/accounting/dashboard', label: 'Dashboard', access: 'accounting_dashboard' }, { to: '/members', label: 'Members', access: 'members' }, { to: '/tasks', label: 'Tasks', access: 'members' }, { to: '/checkin', label: 'Check In', access: 'check_in' }, { to: '/sales/import', label: 'Import', access: 'import_members' }, { to: '/accounting/contract-history', label: 'Contracts', access: 'contracts' }, { to: '/accounting/package-requests', label: 'Requests', access: 'package_approvals' }, { to: '/retail/reports', label: 'Bar & Shop', access: 'retail_reports' }, { to: '/sales/schedule', label: 'Schedule' }, { to: '/contacts', label: 'Contacts' }],
  Coach:           [{ to: '/coach/dashboard', label: 'Dashboard', access: 'coach_dashboard' }, { to: '/coach/members', label: 'Members', access: 'coach_members' }, { to: '/tasks', label: 'Tasks', access: 'coach_members' }, { to: '/coach/checkin', label: 'Check In', access: 'coach_checkin' }, { to: '/coach/classes', label: 'My Sessions', access: 'class_checkin' }, { to: '/coach/foods', label: 'Foods', access: 'coach_foods' }, { to: '/coach/exercises', label: 'Exercises', access: 'coach_exercises' }, { to: '/coach/clients', label: 'PT Clients', access: 'coach_clients' }, { to: '/coach/my-transfers', label: 'Transfers', access: 'my_transfers' }, { to: '/sales/schedule', label: 'Schedule' }, { to: '/contacts', label: 'Contacts' }],
  'Head Coach': [{ to: '/coach/dashboard', label: 'Dashboard', access: 'coach_dashboard' }, { to: '/coach/members', label: 'Members', access: 'coach_members' }, { to: '/tasks', label: 'Tasks', access: 'coach_transfer' }, { to: '/coach/checkin', label: 'Check In', access: 'coach_checkin' }, { to: '/coach/classes', label: 'My Sessions', access: 'class_checkin' }, { to: '/coach/foods', label: 'Foods', access: 'coach_foods' }, { to: '/coach/exercises', label: 'Exercises', access: 'coach_exercises' }, { to: '/coach/clients', label: 'PT Clients', access: 'coach_clients' }, { to: '/coach/attendance', label: 'Attendance', access: 'coach_attendance' }, { to: '/reports', label: 'Reports', access: 'reports' }, { to: '/management', label: 'Management', access: MANAGEMENT_ACCESS_KEYS }, { to: '/sales/schedule', label: 'Schedule' }, { to: '/contacts', label: 'Contacts' }],
  Retail:        [{ to: '/retail/pos', label: 'Bar & Shop', access: 'retail_pos' }, { to: '/sales/schedule', label: 'Schedule' }, { to: '/contacts', label: 'Contacts' }],
};

export const BOTTOM_NAV_CONFIG = {
  Receptionist: [
    { to: '/checkin', label: 'Check In', icon: 'checkin' },
    { to: '/members', label: 'Members', icon: 'members' },
    { to: '/contacts', label: 'Contacts', icon: 'contacts' },
  ],
  Sales: [
    { to: '/sales/dashboard', label: 'Dashboard', icon: 'dashboard' },
    { to: '/sales/members', label: 'Members', icon: 'members' },
    { to: '/checkin', label: 'Check In', icon: 'checkin' },
    { to: '/sales/my-callcenter', label: 'Calls', icon: 'callcenter' },
  ],
  'Sales Manager': [
    { to: '/sales/dashboard', label: 'Dashboard', icon: 'dashboard' },
    { to: '/members', label: 'Members', icon: 'members' },
    { to: '/checkin', label: 'Check In', icon: 'checkin' },
    { to: '/tasks', label: 'Tasks', icon: 'tasks' },
  ],
  Coach: [
    { to: '/coach/dashboard', label: 'Dashboard', icon: 'dashboard' },
    { to: '/coach/members', label: 'Trainees', icon: 'members' },
    { to: '/coach/checkin', label: 'Check In', icon: 'checkin' },
    { to: '/tasks', label: 'Tasks', icon: 'tasks' },
  ],
  'Head Coach': [
    { to: '/coach/dashboard', label: 'Dashboard', icon: 'dashboard' },
    { to: '/coach/members', label: 'Trainees', icon: 'members' },
    { to: '/coach/checkin', label: 'Check In', icon: 'checkin' },
    { to: '/tasks', label: 'Tasks', icon: 'tasks' },
  ],
  Accountant: [
    { to: '/accounting/dashboard', label: 'Dashboard', icon: 'dashboard' },
    { to: '/members', label: 'Members', icon: 'members' },
    { to: '/checkin', label: 'Check In', icon: 'checkin' },
    { to: '/accounting/contract-history', label: 'Contracts', icon: 'contracts' },
  ],
  Retail: [
    { to: '/retail/pos', label: 'Bar & Shop', icon: 'retail' },
    { to: '/contacts', label: 'Contacts', icon: 'contacts' },
  ],
  Owner: [
    { to: '/owner/dashboard', label: 'Dashboard', icon: 'dashboard' },
    { to: '/members', label: 'Members', icon: 'members' },
    { to: '/checkin', label: 'Check In', icon: 'checkin' },
    { to: '/tasks', label: 'Tasks', icon: 'tasks' },
  ],
  'General Manager': [
    { to: '/owner/dashboard', label: 'Dashboard', icon: 'dashboard' },
    { to: '/members', label: 'Members', icon: 'members' },
    { to: '/checkin', label: 'Check In', icon: 'checkin' },
    { to: '/tasks', label: 'Tasks', icon: 'tasks' },
  ],
};

const ANALYTICS_ROLES = ['Owner', 'General Manager', 'Sales Manager', 'Accountant'];

/**
 * Bottom tabs for a role. Pass the user and hasFeature to drop tabs the gym's
 * plan (or the person's access) no longer allows; remaining tabs move up.
 */
function withLockedFlag(item, hasFeature) {
  const unlocked = routeFeatureAllowed(hasFeature, item.to);
  return unlocked ? item : { ...item, locked: true };
}

export function bottomNavFor(role, user, hasFeature, showOutOfPlanKeys = []) {
  const roleNav = BOTTOM_NAV_CONFIG[role] || BOTTOM_NAV_CONFIG.Receptionist;
  const allowed = user && typeof hasFeature === 'function'
    ? roleNav
        .filter((item) => {
          if (!canSeeRoute(user, () => true, item.to)) return false;
          if (routeFeatureAllowed(hasFeature, item.to)) return true;
          return canShowLockedNavTarget(user, item.to, showOutOfPlanKeys);
        })
        .map((item) => withLockedFlag(item, hasFeature))
    : roleNav;
  return allowed.slice(0, 4);
}

function navAccessAllowed(keys, access) {
  if (!keys || !access) return true;
  const needed = Array.isArray(access) ? access : [access];
  return needed.some((key) => keys.includes(key));
}

function insertBeforeContacts(visible, item) {
  const contactsAt = visible.findIndex((entry) => entry.to === '/contacts');
  if (contactsAt >= 0) visible.splice(contactsAt, 0, item);
  else visible.push(item);
}

/**
 * Contacts stays last for every role, except Owner where Settings remains last
 * and Contacts sits immediately before it.
 */
function ensureContactsLast(visible) {
  const contactsAt = visible.findIndex((entry) => entry.to === '/contacts');
  if (contactsAt < 0) return;
  const [contacts] = visible.splice(contactsAt, 1);
  const settingsAt = visible.findIndex((entry) => entry.to === '/owner/settings');
  if (settingsAt >= 0) {
    visible.splice(settingsAt, 0, contacts);
    return;
  }
  visible.push(contacts);
}

/** Same visibility rules the sidebar used inline. */
export function visibleNavItems(user, hasFeature = () => true, showOutOfPlanKeys = []) {
  const rawItems = NAV[user?.role] ?? NAV.Receptionist;
  const keys = Array.isArray(user?.access) ? user.access : null;
  const visible = rawItems.filter((item) => {
    if (!navAccessAllowed(keys, item.access)) return false;
    // Plan gating: hide missing modules unless platform allow-listed for preview.
    if (!routeFeatureAllowed(hasFeature, item.to)) {
      return canShowLockedNavTarget(user, item.to, showOutOfPlanKeys);
    }
    return true;
  }).map((item) => withLockedFlag(item, hasFeature));
  const seenPaths = new Set(visible.map((item) => item.to));
  const seenLabels = new Set(visible.map((item) => navLabelKey(item.label)));
  const markSeen = (item) => {
    seenPaths.add(item.to);
    seenLabels.add(navLabelKey(item.label));
  };
  const canSeeAnalytics = ANALYTICS_ROLES.includes(user?.role) && hasAccess(user, ['reports', 'owner_dashboard', 'accounting_dashboard', 'sales_dashboard']);
  const analyticsUnlocked = routeFeatureAllowed(hasFeature, '/analytics');
  const analyticsVisible = analyticsUnlocked || canShowLockedNavTarget(user, '/analytics', showOutOfPlanKeys);
  if (canSeeAnalytics && analyticsVisible && !seenPaths.has('/analytics')) {
    const analytics = withLockedFlag({ to: '/analytics', label: 'Analytics' }, hasFeature);
    markSeen(analytics);
    insertBeforeContacts(visible, analytics);
  }
  // Reports hub: any role that can open /reports (REPORTS_ACCESS_KEYS).
  const reportsUnlocked = routeFeatureAllowed(hasFeature, '/reports');
  const reportsVisible = reportsUnlocked || canShowLockedNavTarget(user, '/reports', showOutOfPlanKeys);
  if (hasReportsAccess(user, () => true) && reportsVisible && !seenPaths.has('/reports')) {
    const reports = withLockedFlag({ to: '/reports', label: 'Reports', access: REPORTS_ACCESS_KEYS }, hasFeature);
    markSeen(reports);
    insertBeforeContacts(visible, reports);
  }
  // Management hub: any role with a hub-card feature (packages, schedule, staff, …).
  const managementUnlocked = routeFeatureAllowed(hasFeature, '/management');
  const managementVisible = managementUnlocked || canShowLockedNavTarget(user, '/management', showOutOfPlanKeys);
  if (hasManagementAccess(user) && managementVisible && !seenPaths.has('/management')) {
    const management = withLockedFlag(
      { to: '/management', label: 'Management', access: MANAGEMENT_ACCESS_KEYS },
      hasFeature,
    );
    markSeen(management);
    insertBeforeContacts(visible, management);
  }
  // Own payslips and clock-in, for everyone on the payroll.
  if (user?.role && user.role !== 'Owner' && routeFeatureAllowed(hasFeature, '/my-pay')) {
    const myPay = { to: '/my-pay', label: 'My Pay' };
    markSeen(myPay);
    insertBeforeContacts(visible, myPay);
  }
  const accessUnlocked = routeFeatureAllowed(hasFeature, '/owner/access');
  const accessVisible = accessUnlocked || canShowLockedNavTarget(user, '/owner/access', showOutOfPlanKeys);
  if (
    ['Owner', 'General Manager', 'Sales Manager'].includes(user?.role)
    && hasAccess(user, 'access_control')
    && accessVisible
    && !seenPaths.has('/owner/access')
    && !seenPaths.has('/management/access')
  ) {
    const accessNav = withLockedFlag({ to: '/owner/access', label: 'Access', access: 'access_control' }, hasFeature);
    markSeen(accessNav);
    seenPaths.add('/management/access');
    insertBeforeContacts(visible, accessNav);
  }
  const extras = Array.isArray(user?.navExtras) ? user.navExtras : [];
  for (const extra of extras) {
    if (!extra?.to) continue;
    const unlocked = routeFeatureAllowed(hasFeature, extra.to);
    if (!unlocked && !canShowLockedNavTarget(user, extra.to, showOutOfPlanKeys)) continue;
    const label = extra.label || 'Feature';
    // Non-default grants often add alternate role paths (coach/accounting dashboards,
    // my-callcenter, management access) that collide with the role's existing tabs.
    if (seenPaths.has(extra.to) || seenLabels.has(navLabelKey(label))) continue;
    const item = withLockedFlag({ to: extra.to, label, access: extra.key }, hasFeature);
    markSeen(item);
    if (extra.to === '/owner/access' || extra.to === '/management/access') {
      seenPaths.add('/owner/access');
      seenPaths.add('/management/access');
    }
    insertBeforeContacts(visible, item);
  }
  ensureContactsLast(visible);
  return visible;
}

function navLabelKey(label) {
  return String(label || '').trim().toLowerCase();
}
