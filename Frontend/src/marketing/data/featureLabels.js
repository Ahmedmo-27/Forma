/** Human labels for plan feature keys (mirrors platform Feature catalog). */
export const FEATURE_LABELS = {
  members: "Members management",
  checkin: "Access & check-in",
  packages: "Packages & subscriptions",
  pt_tracking: "Personal training (PT)",
  accounting: "Ledger & accounting",
  exception_approvals: "Exception approvals",
  shared_packages: "Shared packages",
  sales_crm: "Sales pipeline & CRM",
  whatsapp: "WhatsApp automation",
  excel_import: "Excel import & export",
  exec_analytics: "Executive analytics",
  funnels: "Sales conversion funnels",
  business_intelligence: "Business intelligence",
  multi_branches: "Multi-branch locations",
  inbox: "Shared inbox",
  retail: "Bar & Shop (retail POS)",
  maintenance: "Facility maintenance",
  tasks: "Tasks & transfers",
  coaching: "Coaching workspace",
  reports_basic: "Basic reports",
  contacts: "Contacts directory",
  staff_management: "Staff management",
  access_control: "Access control",
  locations: "Branch settings",
  notifications: "Notifications & announcements",
  mobile_app: "Member mobile app",
  forma_bot: "Forma Bot",
  payroll: "Payroll",
  staff_attendance: "Staff attendance",
};

export function labelFeature(key) {
  if (!key) return "";
  if (FEATURE_LABELS[key]) return FEATURE_LABELS[key];
  return String(key)
    .replace(/_/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}
