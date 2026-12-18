import { useNavigate } from 'react-router-dom';
import {
  BarChart3,
  CalendarDays,
  ClipboardList,
  Dumbbell,
  LayoutDashboard,
  Mail,
  MessageCircle,
  Banknote,
  Package,
  RefreshCw,
  Apple,
  ScrollText,
  Shield,
  Smartphone,
  CalendarClock,
  BellRing,
  Tags,
  Ticket,
  UserRound,
  Users,
  Wrench,
} from 'lucide-react';
import Layout from '../components/Layout';
import { PageHeader } from '../components/ui';
import usePageTitle from '../hooks/usePageTitle';
import { useAuth } from '../context/AuthContext';
import { hasAccess } from '../lib/access';
import { useTenant } from '../context/TenantContext';
import { routeFeatureAllowed } from '../lib/canSeeRoute';
import { useI18n } from '../i18n/useI18n';

function MgmtCard({ icon: Icon, title, sub, to, iconBg = '#F0F9FF', walkthrough }) {
  const navigate = useNavigate();
  return (
    <div
      data-walkthrough={walkthrough || undefined}
      onClick={() => navigate(to)}
      style={{
        display: 'flex', alignItems: 'center', gap: 14,
        background: 'var(--card)', border: '1px solid var(--border)',
        borderRadius: 12, padding: '16px 18px', cursor: 'pointer',
        transition: 'all 0.15s cubic-bezier(0.16,1,0.3,1)',
        boxShadow: '0 1px 3px rgba(0,0,0,0.05)',
        flex: '1 1 220px', minWidth: 0,
      }}
      onMouseEnter={e => { e.currentTarget.style.borderColor = 'var(--navy)'; e.currentTarget.style.boxShadow = '0 4px 16px color-mix(in srgb, var(--navy) 12%, transparent)'; e.currentTarget.style.transform = 'translateY(-2px)'; }}
      onMouseLeave={e => { e.currentTarget.style.borderColor = 'var(--border)'; e.currentTarget.style.boxShadow = '0 1px 3px rgba(0,0,0,0.05)'; e.currentTarget.style.transform = 'none'; }}
    >
      <div style={{ width: 44, height: 44, borderRadius: 10, flexShrink: 0, background: iconBg, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--icon, var(--navy))' }}>
        {Icon ? <Icon size={22} strokeWidth={1.75} aria-hidden="true" /> : null}
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <p style={{ fontSize: 14, fontWeight: 700, color: 'var(--t1)', marginBottom: 2 }}>{title}</p>
        <p style={{ fontSize: 12, color: 'var(--t3)' }}>{sub}</p>
      </div>
      <svg className="rtl-flip" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--t4)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
        <polyline points="9 18 15 12 9 6" />
      </svg>
    </div>
  );
}

function Section({ title, sub, children }) {
  return (
    <div style={{ marginBottom: 32 }}>
      <div style={{ marginBottom: 14 }}>
        <h2 style={{ fontSize: 16, fontWeight: 700, color: 'var(--t1)', marginBottom: 3 }}>{title}</h2>
        <p style={{ fontSize: 13, color: 'var(--t3)' }}>{sub}</p>
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
        {children}
      </div>
    </div>
  );
}

export default function Management() {
  const { t } = useI18n();
  usePageTitle(t('Management'));
  const { user } = useAuth();

  const { hasFeature, hasSessions, allowsOpenGymDropIns, allowsSessionDropIns } = useTenant();

  // Each card needs the person's access key AND the gym's plan feature for its page.
  const allow = (key, to) => hasAccess(user, key) && routeFeatureAllowed(hasFeature, to);
  const whatsappTo = user?.role === 'Head Coach' ? '/coach/whatsapp-templates' : '/sales/whatsapp-templates';
  const show = {
    requests: allow(['approve_requests', 'sales_members'], '/sales/requests'),
    packages: allow(['packages', 'packages_create', 'packages_update', 'packages_delete'], '/sales/packages'),
    sessions: hasSessions && allow('packages', '/sales/sessions'),
    sessionCategories: hasSessions && allow('packages', '/sales/session-categories'),
    dropInPricing: (allowsOpenGymDropIns || allowsSessionDropIns) && allow('packages', '/sales/drop-in-pricing'),
    dropIns: (allowsOpenGymDropIns || allowsSessionDropIns) && allow(['check_in', 'packages'], '/sales/drop-ins'),
    appInbox: allow(['check_in', 'members'], '/app-inbox'),
    appNotifications: hasFeature('mobile_app') && allow('app_push', '/app-notifications'),
    whatsapp: allow('whatsapp_templates', whatsappTo),
    salesTeam: allow('sales_team', '/sales/team'),
    staff: allow('staff', '/sales/staff'),
    contracts: allow('contracts', '/accounting/contract-history'),
    coachTeam: allow('coach_team', '/coach/team'),
    // Create Staff already creates coaches; keep this only for roles without it (Head Coach).
    coachStaff: !allow('staff', '/sales/staff') && allow('coach_staff', '/coach/staff'),
    coachTransfers: allow('my_transfers', '/coach/my-transfers'),
    coachFoods: allow('coach_foods', '/coach/foods'),
    coachExercises: allow('coach_exercises', '/coach/exercises'),
    coachClients: allow('coach_clients', '/coach/clients'),
    ptApp: allow('coach_clients', '/coach/pt-app'),
    ptTimes: allow('coach_clients', '/coach/pt-times'),
    coachAttendance: allow('coach_attendance', '/coach/attendance'),
    assignCoaches: allow('coach_transfer', '/tasks'),
    taskRequests: ['Owner', 'General Manager'].includes(user?.role) && routeFeatureAllowed(hasFeature, '/tasks/requests'),
    teams: allow('teams_overview', '/owner/teams'),
    accessControl: allow('access_control', '/management/access'),
    packageRequests: allow('package_approvals', '/accounting/package-requests'),
    accountingDashboard: allow('accounting_dashboard', '/accounting/dashboard'),
    retailReports: allow('retail_reports', '/retail/reports'),
    payroll: allow(['payroll', 'payroll_team'], '/payroll'),
    staffAttendance: allow(['staff_attendance', 'payroll_team'], '/payroll/attendance'),
    quickTransfer: (hasAccess(user, 'transfer') || hasAccess(user, 'coach_transfer')) && routeFeatureAllowed(hasFeature, '/management/quick-transfer'),
    maintenance: allow(['maintenance_checklist', 'manage_maintenance'], '/maintenance'),
  };
  return (
    <Layout>
      <PageHeader walkthrough="management-header" title={t('Management')} />
      <div className="page-wrap" data-walkthrough="management-board" style={{ paddingTop: 24, paddingBottom: 40 }}>

        {/* ── Operations ──────────────────────────────────────── */}
        {(show.requests || show.taskRequests || show.packages || show.sessions || show.sessionCategories || show.dropInPricing || show.dropIns || show.appInbox || show.appNotifications || show.whatsapp || show.coachAttendance || show.assignCoaches || show.maintenance) && (
          <Section title={t('Operations')} sub={t('Requests, packages, attendance and assignments')}>
            {show.requests && (
              <MgmtCard walkthrough="mgmt-requests" icon={ClipboardList} title={t('Requests')}    sub={t('Package assignment requests')}      to="/sales/requests"           iconBg="#F0F9FF" />
            )}
            {show.taskRequests && (
              <MgmtCard walkthrough="mgmt-task-requests" icon={ClipboardList} title={t('Task Requests')} sub={t('Approve task assignments from staff')} to="/tasks/requests" iconBg="#FFFBEB" />
            )}
            {show.packages && (
              <MgmtCard walkthrough="mgmt-packages" icon={Package} title={t('Packages')}    sub={t('Manage membership packages')}       to="/sales/packages"           iconBg="#F0F9FF" />
            )}
            {show.sessions && (
              <MgmtCard walkthrough="mgmt-sessions" icon={CalendarDays} title={t('Sessions')} sub={t('Session catalog for package inclusions')} to="/sales/sessions" iconBg="#F0F9FF" />
            )}
            {show.sessionCategories && (
              <MgmtCard walkthrough="mgmt-session-categories" icon={Tags} title={t('Session categories')} sub={t('Group sessions for category packages')} to="/sales/session-categories" iconBg="#F0F9FF" />
            )}
            {show.dropInPricing && (
              <MgmtCard walkthrough="mgmt-drop-in-pricing" icon={Ticket} title={t('Drop-in pricing')} sub={t('Defaults plus per-session and per-branch prices')} to="/sales/drop-in-pricing" iconBg="#F0F9FF" />
            )}
            {show.dropIns && (
              <MgmtCard walkthrough="mgmt-drop-ins" icon={Ticket} title={t('Drop-ins')} sub={t('Record open gym and session drop-ins')} to="/sales/drop-ins" iconBg="#F0F9FF" />
            )}
            {show.appInbox && (
              <MgmtCard walkthrough="mgmt-app-inbox" icon={Smartphone} title={t('App inbox')} sub={t('Orders, class bookings and requests from the member app')} to="/app-inbox" iconBg="#F0F9FF" />
            )}
            {show.appNotifications && (
              <MgmtCard icon={BellRing} title={t('App notifications')} sub={t('Send your own push notifications to the member app')} to="/app-notifications" iconBg="#FEF3C7" />
            )}
            {show.maintenance && (
              <MgmtCard walkthrough="mgmt-maintenance" icon={Wrench} title={t('Maintenance')} sub={t('Branch maintenance checklist')} to="/maintenance" iconBg="#F0F9FF" />
            )}
            {show.coachAttendance && (
              <MgmtCard walkthrough="mgmt-attendance" icon={CalendarDays} title={t('Attendance')} sub={t('Peak check-in times by weekday and hour')} to="/coach/attendance" iconBg="#F0F9FF" />
            )}
            {show.assignCoaches && (
              <MgmtCard walkthrough="mgmt-assign-coaches" icon={Dumbbell} title={t('Assign Coaches')} sub={t('Quick or bulk assign members to coaches')} to="/tasks" iconBg="#F0F9FF" />
            )}
            {show.whatsapp && (
              <MgmtCard walkthrough="mgmt-wa-messages" icon={MessageCircle} title={t('WA Messages')} sub={t('WhatsApp message templates')}
                to={whatsappTo}
                iconBg="#F0FDF4" />
            )}
          </Section>
        )}

        {(show.teams || show.salesTeam || show.staff || show.contracts || show.coachTeam || show.coachStaff || show.coachTransfers || show.coachFoods || show.coachExercises || show.coachClients || show.ptTimes) && (
          <Section title={t('Team & Staff')} sub={t('Team members and staff accounts')}>
            {show.teams && (
              <MgmtCard walkthrough="mgmt-team" icon={Users} title={t('Team')} sub={t('All teams at a glance')} to="/owner/teams" iconBg="#FFF7ED" />
            )}
            {show.salesTeam && !show.teams && (
              <MgmtCard walkthrough="mgmt-sales-team" icon={Users} title={t('Sales Team')}  sub={t('Sales team overview & stats')}      to="/sales/team"   iconBg="#FFF7ED" />
            )}
            {show.staff && (
              <MgmtCard walkthrough="mgmt-create-staff" icon={UserRound} title={t('Create Staff Account')} sub={t('Create a new staff account')} to="/sales/staff" iconBg="#FFF7ED" />
            )}
            {show.contracts && (
              <MgmtCard
                walkthrough="mgmt-contracts"
                icon={ScrollText}
                title={t('Contracts')}
                sub={user?.role === 'Sales' ? t('Your sold contracts') : t('All member contracts')}
                to="/accounting/contract-history"
                iconBg="#FFF7ED"
              />
            )}
            {show.coachTeam && (
              <MgmtCard walkthrough="mgmt-coach-team" icon={Users} title={t('Coaches Team')}  sub={t('Coaches team overview & stats')}      to="/coach/team"   iconBg="#FFF7ED" />
            )}
            {show.coachStaff && (
              <MgmtCard walkthrough="mgmt-create-coach" icon={UserRound} title={t('Create Coach Account')} sub={t('Create a new coach account')} to="/coach/staff" iconBg="#FFF7ED" />
            )}
            {show.coachTransfers && (
              <MgmtCard walkthrough="mgmt-transfers" icon={RefreshCw} title={t('Transfers')}   sub={t('Coach member transfers log')}       to="/coach/my-transfers" iconBg="#FFF7ED" />
            )}
            {show.coachFoods && (
              <MgmtCard icon={Apple} title={t('Food Database')} sub={t('Foods and nutrition values for nutrition plans')} to="/coach/foods" iconBg="#F0FDF4" />
            )}
            {show.coachExercises && (
              <MgmtCard icon={Dumbbell} title={t('Exercise Library')} sub={t('Exercises and gym machines for workout plans')} to="/coach/exercises" iconBg="#EFF6FF" />
            )}
            {show.coachClients && (
              <MgmtCard icon={ClipboardList} title={t('PT Clients & Plans')} sub={t('Workout and nutrition plans, progress and adherence')} to="/coach/clients" iconBg="#FEF3C7" />
            )}
            {show.ptTimes && (
              <MgmtCard icon={CalendarClock} title={t('PT times')} sub={t('1:1 times your PT clients book in the app')} to="/coach/pt-times" iconBg="#EEF2FF" />
            )}
            {show.ptApp && (
              <MgmtCard icon={Smartphone} title={t('PT in the App')} sub={t('Members who asked about PT, and coach profiles in the app')} to="/coach/pt-app" iconBg="#ECFDF5" />
            )}
          </Section>
        )}

        {show.accessControl && (
          <Section title={t('Admin')} sub={user?.role === 'Owner' ? t('Owner tools and staff access') : t('Staff access for your team')}>
            <MgmtCard walkthrough="mgmt-access" icon={Shield} title={t('Access Control')} sub={t('Manage role defaults, staff roles, and individual permissions')} to="/management/access" iconBg="#F5F3FF" />
          </Section>
        )}

        {(show.packageRequests || show.accountingDashboard || show.retailReports || show.payroll || show.staffAttendance) && (
          <Section title={t('Accounting')} sub={t('Financial management tools')}>
            {show.accountingDashboard && (
              <MgmtCard walkthrough="mgmt-accounting-dashboard" icon={LayoutDashboard} title={t('Accounting')} sub={t('Accounting dashboard')} to="/accounting/dashboard" iconBg="#F0FDF4" />
            )}
            {show.packageRequests && (
              <MgmtCard walkthrough="mgmt-package-requests" icon={Mail} title={t('Package Requests')} sub={t('Pending package approvals')} to="/accounting/package-requests" iconBg="#F0FDF4" />
            )}
            {show.retailReports && (
              <MgmtCard walkthrough="mgmt-retail-reports" icon={BarChart3} title={t('Retail Revenue')} sub={t('Bar and shop revenue reports')} to="/retail/reports" iconBg="#F0FDF4" />
            )}
            {show.payroll && (
              <MgmtCard walkthrough="mgmt-payroll" icon={Banknote} title={t('Payroll')} sub={t('Salaries, commissions, bonuses and payslips')} to="/payroll" iconBg="#F0FDF4" />
            )}
            {show.staffAttendance && (
              <MgmtCard walkthrough="mgmt-staff-attendance" icon={CalendarDays} title={t('Staff Attendance')} sub={t('Shifts, lateness and absences')} to="/payroll/attendance" iconBg="#F0FDF4" />
            )}
          </Section>
        )}

        {show.quickTransfer && (
          <Section title={t('Members')} sub={t('Member management tools')}>
            <MgmtCard walkthrough="mgmt-quick-transfer" icon={RefreshCw} title={t('Quick Transfer')} sub={t('Transfer a member to a sales rep or coach')} to="/management/quick-transfer" iconBg="#F0F9FF" />
          </Section>
        )}

      </div>
    </Layout>
  );
}
