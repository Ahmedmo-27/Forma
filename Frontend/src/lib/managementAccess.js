/**
 * Access keys that unlock at least one card on the Management hub.
 * Keep in sync with the `show` map in pages/Management.jsx.
 */
export const MANAGEMENT_ACCESS_KEYS = [
  'management',
  'approve_requests',
  'request_assignment',
  'request_takeover',
  'packages',
  'packages_create',
  'packages_update',
  'packages_delete',
  'check_in',
  'app_push',
  'whatsapp_templates',
  'sales_team',
  'staff',
  'contracts',
  'coach_team',
  'coach_targets',
  'coach_staff',
  'my_transfers',
  'coach_foods',
  'coach_exercises',
  'coach_clients',
  'coach_attendance',
  'coach_transfer',
  'teams_overview',
  'access_control',
  'package_approvals',
  'transfer',
  'maintenance_checklist',
  'manage_maintenance',
  'retail_reports',
  'accounting_dashboard',
  'payroll',
  'payroll_team',
  'staff_attendance',
];

/** Plan features for any module linked from the Management hub. */
export const MANAGEMENT_PLAN_FEATURES = [
  'staff_management',
  'access_control',
  'tasks',
  'packages',
  'sales_crm',
  'whatsapp',
  'checkin',
  'maintenance',
  'coaching',
  'accounting',
  'exception_approvals',
  'app_notifications',
  'payroll',
  'staff_attendance',
];

/** True when the person has any access key that belongs on the Management page. */
export function hasManagementAccess(user) {
  const keys = Array.isArray(user?.access) ? user.access : null;
  if (!keys) return Boolean(user);
  return MANAGEMENT_ACCESS_KEYS.some((key) => keys.includes(key));
}
