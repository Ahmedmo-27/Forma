import { ANALYTICS_ROLES } from './routeAccess.js';
import { MANAGEMENT_ACCESS_KEYS, MANAGEMENT_PLAN_FEATURES } from './managementAccess.js';

/**
 * Tenant routes that PrivateRoute guards. App.jsx renders this list.
 *
 * Every route names the plan feature that unlocks it (`feature`). Super admin
 * turns features on or off per plan and per gym, so a route without a feature
 * could never be switched off. A list means any one of those features unlocks
 * the page (used by hub pages that link to several modules).
 */
export const REPORT_FEATURES = ['reports_basic', 'exec_analytics', 'funnels', 'business_intelligence'];

// Each route's `access` keys must match what the page's API endpoints accept
// (taskRoutes assigning/assigned guards, salesRequestRoutes GET /). A key the
// server ignores lets a role open a page that then fails or shows nothing.
export const TENANT_GUARDS = [
  { path: '/account/whatsapp', feature: 'whatsapp', page: 'ConnectWhatsApp' },
  { path: '/inbox', feature: 'inbox', access: 'inbox_view', page: 'Inbox' },
  { path: '/account/channels', feature: 'inbox', access: 'inbox_view', page: 'ConnectChannels' },
  { path: '/members', roles: ['Owner', 'General Manager', 'Sales Manager', 'Accountant', 'Head Coach', 'Receptionist'], feature: 'members', access: 'members', page: 'Members' },
  { path: '/tasks', roles: ['Owner', 'General Manager', 'Sales Manager', 'Head Coach', 'Sales', 'Coach'], feature: 'tasks', access: ['sales_members', 'coach_members', 'transfer', 'coach_transfer'], page: 'Tasks' },
  { path: '/tasks/assign', roles: ['Owner', 'General Manager', 'Sales Manager', 'Head Coach'], feature: 'tasks', access: ['transfer', 'coach_transfer'], page: 'AssigningTasksPage' },
  { path: '/tasks/filter', roles: ['Owner', 'General Manager', 'Sales Manager', 'Head Coach'], feature: 'tasks', access: ['transfer', 'coach_transfer'], page: 'TaskFilterPage' },
  { path: '/tasks/filter/results', roles: ['Owner', 'General Manager', 'Sales Manager', 'Head Coach', 'Sales', 'Coach'], feature: 'tasks', access: ['transfer', 'coach_transfer'], page: 'TaskFilterResultsPage' },
  { path: '/tasks/requests', roles: ['Owner', 'General Manager'], feature: 'tasks', page: 'TaskAssignmentRequestsPage' },
  { path: '/tasks/assigned', roles: ['Sales', 'Coach', 'Head Coach'], feature: 'tasks', access: ['sales_members', 'coach_members', 'transfer', 'coach_transfer'], page: 'AssignedTasksPage' },
  { path: '/members/:id', roles: ['Receptionist', 'Owner', 'Sales', 'Sales Manager', 'Coach', 'Head Coach', 'Accountant', 'General Manager'], feature: 'members', access: 'member_profile', page: 'MemberProfile' },
  { path: '/checkin', roles: ['Receptionist', 'Owner', 'General Manager', 'Sales Manager', 'Sales'], feature: 'checkin', access: 'check_in', page: 'CheckIn' },
  { path: '/maintenance', feature: 'maintenance', access: ['maintenance_checklist', 'manage_maintenance'], page: 'MaintenancePage' },
  { path: '/payroll', feature: 'payroll', access: ['payroll', 'payroll_team'], page: 'PayrollPage' },
  { path: '/payroll/attendance', feature: 'staff_attendance', access: ['staff_attendance', 'payroll_team'], page: 'StaffAttendancePage' },
  { path: '/my-pay', feature: ['payroll', 'staff_attendance'], page: 'MyPayPage' },
  { path: '/retail/pos', feature: 'retail', access: 'retail_pos', page: 'RetailPosPage' },
  { path: '/retail/sales', feature: 'retail', access: ['retail_pos', 'retail_manage', 'retail_reports'], page: 'RetailSalesPage' },
  { path: '/retail/products', feature: 'retail', access: 'retail_manage', page: 'RetailProductsPage' },
  { path: '/retail/vendors', feature: 'retail', access: ['retail_manage', 'retail_reports'], page: 'RetailVendorsPage' },
  { path: '/retail/reports', feature: 'retail', access: 'retail_reports', page: 'RetailReportsPage' },
  { path: '/sales/dashboard', roles: ['Sales', 'Sales Manager', 'Owner', 'General Manager'], feature: 'sales_crm', access: 'sales_dashboard', page: 'SalesDashboard' },
  { path: '/sales/members', roles: ['Sales', 'Sales Manager', 'Owner', 'General Manager'], feature: 'sales_crm', access: 'sales_members', page: 'SalesMembers' },
  { path: '/sales/expiring', roles: ['Sales', 'Sales Manager'], feature: 'sales_crm', access: 'sales_members', page: 'SalesExpiring' },
  { path: '/sales/pipeline', roles: ['Sales', 'Sales Manager', 'Owner', 'General Manager'], feature: 'sales_crm', access: 'sales_members', page: 'SalesPipeline' },
  { path: '/sales/requests', roles: ['Sales', 'Sales Manager', 'Owner', 'General Manager'], feature: 'sales_crm', access: ['approve_requests', 'sales_members'], page: 'SalesRequests' },
  { path: '/sales/team', roles: ['Sales Manager', 'Owner', 'General Manager', 'Accountant'], feature: 'sales_crm', access: 'sales_team', page: 'SalesTeam' },
  { path: '/sales/team/receptionist/:id', roles: ['Sales Manager', 'Owner', 'General Manager'], feature: 'sales_crm', access: 'sales_team', page: 'ReceptionistProfile' },
  { path: '/sales/team/:id', roles: ['Sales Manager', 'Owner', 'General Manager', 'Accountant'], feature: 'sales_crm', access: 'sales_team', page: 'SalesPersonProfile' },
  { path: '/sales/callcenter', roles: ['Sales Manager', 'Owner', 'General Manager'], feature: 'sales_crm', access: 'manager_call_center', page: 'CallCenter' },
  { path: '/sales/staff', roles: ['Sales Manager', 'Owner', 'General Manager'], feature: 'staff_management', access: 'staff', page: 'ManageStaff' },
  { path: '/sales/packages', roles: ['Sales Manager', 'Owner', 'General Manager'], feature: 'packages', access: ['packages', 'packages_create', 'packages_update', 'packages_delete'], page: 'ManagePackages' },
  { path: '/sales/sessions', roles: ['Sales Manager', 'Owner', 'General Manager'], feature: 'packages', access: 'packages', page: 'ManageSessions' },
  { path: '/sales/session-categories', roles: ['Sales Manager', 'Owner', 'General Manager'], feature: 'packages', access: 'packages', page: 'ManageSessionCategories' },
  // Every role sees the timetable; the page hides what the person may not do.
  { path: '/sales/schedule', feature: 'packages', page: 'SessionSchedule' },
  { path: '/sales/drop-in-pricing', roles: ['Sales Manager', 'Owner', 'General Manager'], feature: 'packages', access: 'packages', page: 'DropInPricing' },
  { path: '/app-inbox', roles: ['Receptionist', 'Owner', 'General Manager', 'Sales Manager', 'Sales'], feature: 'mobile_app', access: ['check_in', 'members'], page: 'AppInbox' },
  { path: '/app-notifications', roles: ['Owner', 'General Manager', 'Sales Manager'], feature: 'app_notifications', access: 'app_push', page: 'AppNotifications' },
  { path: '/sales/drop-ins', roles: ['Receptionist', 'Owner', 'General Manager', 'Sales Manager', 'Sales'], feature: ['checkin', 'packages'], access: ['check_in', 'packages'], page: 'DropIns' },
  { path: '/sales/whatsapp-templates', roles: ['Sales Manager', 'Owner', 'General Manager', 'Accountant', 'Head Coach'], feature: 'whatsapp', access: 'whatsapp_templates', page: 'ManageWhatsAppTemplates' },
  { path: '/coach/whatsapp-templates', roles: ['Head Coach', 'General Manager'], feature: 'whatsapp', access: 'whatsapp_templates', page: 'ManageWhatsAppTemplates' },
  { path: '/sales/targets', roles: ['Sales Manager', 'Owner', 'General Manager', 'Accountant'], feature: 'accounting', access: 'targets', page: 'TargetDashboard' },
  { path: '/sales/subscriptions', roles: ['Sales'], feature: 'sales_crm', access: 'sales_dashboard', page: 'SalesSubscriptions' },
  { path: '/sales/my-callcenter', roles: ['Sales'], feature: 'sales_crm', access: 'my_call_center', page: 'SalesCallCenter' },
  { path: '/sales/import', roles: ['Sales Manager', 'Owner', 'General Manager', 'Sales'], feature: 'excel_import', access: 'import_members', page: 'ImportMembers' },
  { path: '/sales/import/review/:draftId', roles: ['Sales Manager', 'Owner', 'General Manager', 'Sales'], feature: 'excel_import', access: 'import_members', page: 'MigrateReview' },
  { path: '/accounting/dashboard', roles: ['Accountant', 'Owner', 'General Manager'], feature: 'accounting', access: 'accounting_dashboard', page: 'AccountantDashboard' },
  { path: '/accounting/package-requests', roles: ['Accountant', 'Owner', 'General Manager'], feature: 'exception_approvals', access: 'package_approvals', page: 'PackageRequests' },
  { path: '/accounting/contract-history', roles: ['Accountant', 'Owner', 'General Manager', 'Sales Manager', 'Sales'], feature: 'accounting', access: 'contracts', page: 'ContractHistory' },
  { path: '/coach/dashboard', roles: ['Coach', 'Head Coach'], feature: 'coaching', access: 'coach_dashboard', page: 'CoachDashboard' },
  { path: '/coach/members', roles: ['Coach', 'Head Coach'], feature: 'coaching', access: 'coach_members', page: 'CoachMembers' },
  { path: '/coach/checkin', roles: ['Coach', 'Head Coach'], feature: 'pt_tracking', access: 'coach_checkin', page: 'CoachCheckin' },
  { path: '/coach/classes', roles: ['Coach', 'Head Coach'], feature: 'packages', access: 'class_checkin', page: 'CoachClasses' },
  { path: '/coach/attendance', roles: ['Head Coach', 'Owner'], feature: 'coaching', access: 'coach_attendance', page: 'AttendanceReport' },
  { path: '/coach/staff', roles: ['Head Coach'], feature: 'staff_management', access: 'coach_staff', page: 'CoachStaff' },
  { path: '/coach/targets', roles: ['Head Coach'], feature: 'coaching', access: 'coach_targets', page: 'CoachTargets' },
  { path: '/coach/team', roles: ['Head Coach'], feature: 'coaching', access: 'coach_team', page: 'CoachTargets' },
  { path: '/coach/team/:id', roles: ['Head Coach'], feature: 'coaching', access: 'coach_team', page: 'CoachProfile' },
  { path: '/coach/my-transfers', roles: ['Coach', 'Head Coach'], feature: 'coaching', access: 'my_transfers', page: 'CoachTransfers' },
  { path: '/coach/foods', roles: ['Coach', 'Head Coach', 'Owner', 'General Manager'], feature: 'coaching_nutrition', access: 'coach_foods', page: 'CoachFoods' },
  { path: '/coach/exercises', roles: ['Coach', 'Head Coach', 'Owner', 'General Manager'], feature: 'coaching_workouts', access: 'coach_exercises', page: 'CoachExercises' },
  // Coaching plans (docs/COACHING_PLANS_PLAN.md): PT clients, the two plan builders, adherence.
  { path: '/coach/clients', roles: ['Coach', 'Head Coach', 'Owner', 'General Manager'], feature: 'coaching_workouts', access: 'coach_clients', page: 'CoachClients' },
  { path: '/coach/plans/workout/:planId', roles: ['Coach', 'Head Coach', 'Owner', 'General Manager'], feature: 'coaching_workouts', access: 'coach_clients', page: 'WorkoutPlanBuilder' },
  { path: '/coach/plans/nutrition/:planId', roles: ['Coach', 'Head Coach', 'Owner', 'General Manager'], feature: 'coaching_nutrition', access: 'coach_clients', page: 'NutritionPlanBuilder' },
  { path: '/coach/adherence', roles: ['Coach', 'Head Coach', 'Owner', 'General Manager'], feature: ['coaching_workouts', 'coaching_nutrition'], access: 'coach_clients', page: 'CoachAdherence' },
  { path: '/coach/pt-times', roles: ['Coach', 'Head Coach', 'Owner', 'General Manager'], feature: 'pt_tracking', access: 'coach_clients', page: 'PtTimes' },
  { path: '/coach/pt-app', roles: ['Coach', 'Head Coach', 'Owner', 'General Manager'], feature: 'app_training', access: 'coach_clients', page: 'PtInApp' },
  { path: '/contacts', feature: 'contacts', page: 'ReceptionContacts' },
  { path: '/owner/dashboard', roles: ['Owner', 'General Manager'], access: 'owner_dashboard', page: 'OwnerDashboard' },
  { path: '/owner/teams', roles: ['Owner', 'General Manager'], feature: 'staff_management', access: 'teams_overview', page: 'OwnerTeams' },
  { path: '/owner/teams/:id', roles: ['Owner', 'General Manager'], feature: 'staff_management', access: 'teams_overview', page: 'OwnerUserProfile' },
  { path: '/owner/settings', roles: ['Owner'], access: 'settings', page: 'TenantSettings' },
  { path: '/owner/access', roles: ['Owner', 'General Manager', 'Sales Manager'], feature: 'access_control', access: 'access_control', page: 'RoleAccess' },
  { path: '/management', feature: MANAGEMENT_PLAN_FEATURES, access: MANAGEMENT_ACCESS_KEYS, page: 'Management' },
  { path: '/management/access', roles: ['Owner', 'General Manager', 'Sales Manager', 'Head Coach'], feature: 'access_control', access: 'access_control', page: 'AccessControl' },
  { path: '/management/quick-transfer', feature: 'tasks', access: ['transfer', 'coach_transfer'], page: 'QuickTransfer' },
  { path: '/analytics', roles: ANALYTICS_ROLES, feature: 'members', page: 'AnalyticsHome' },
  { path: '/reports', roles: ['Owner', 'General Manager', 'Sales Manager', 'Sales', 'Head Coach', 'Accountant'], feature: REPORT_FEATURES, access: ['reports', 'accounting_dashboard', 'targets', 'pt_report'], page: 'Reports' },
  { path: '/reports/executive', roles: ANALYTICS_ROLES, feature: 'business_intelligence', page: 'ExecutiveSummary' },
  { path: '/reports/churn', roles: ANALYTICS_ROLES, feature: 'exec_analytics', page: 'ChurnReport' },
  { path: '/reports/forecast', roles: ANALYTICS_ROLES, feature: 'exec_analytics', page: 'ForecastReport' },
  { path: '/reports/cohorts', roles: ANALYTICS_ROLES, feature: 'exec_analytics', page: 'CohortReport' },
  { path: '/reports/attendance', roles: ANALYTICS_ROLES, feature: 'exec_analytics', page: 'AttendanceReport' },
  { path: '/reports/funnel', roles: ANALYTICS_ROLES, feature: 'funnels', page: 'FunnelReport' },
  // Role lists only for member-status reports — Accountants get advanced analytics via `reports`
  // without inheriting guest/expired/imported lists.
  { path: '/reports/guests', roles: ['Owner', 'General Manager', 'Sales Manager', 'Sales', 'Head Coach'], feature: 'reports_basic', page: 'GuestMembers' },
  { path: '/reports/expired', roles: ['Owner', 'General Manager', 'Sales Manager', 'Sales', 'Head Coach'], feature: 'reports_basic', page: 'ExpiredMembers' },
  { path: '/reports/pt', roles: ['Owner', 'General Manager', 'Head Coach'], feature: 'coaching', access: 'pt_report', page: 'PtReport' },
  { path: '/reports/imported', roles: ['Owner', 'General Manager', 'Sales Manager'], feature: 'reports_basic', page: 'ImportedMembers' },
];
