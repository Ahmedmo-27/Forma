import { useNavigate } from 'react-router-dom';
import {
  Calendar,
  ClipboardList,
  Download,
  Dumbbell,
  Flame,
  Magnet,
  Target,
  TrendingDown,
  TrendingUp,
  Users,
  Wallet,
} from 'lucide-react';
import Layout from '../components/Layout';
import { PageHeader } from '../components/ui';
import usePageTitle from '../hooks/usePageTitle';
import { useAuth } from '../context/AuthContext';
import { useTenant } from '../context/TenantContext';
import { reportCardsFor } from '../lib/reportsAccess';
import { useI18n } from '../i18n/useI18n';

// ── Card ──────────────────────────────────────────────────────────────────────
function ReportCard({ icon: Icon, title, sub, to, iconBg = '#FEF2F2', walkthrough }) {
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
      <div style={{ width: 44, height: 44, flexShrink: 0, borderRadius: 10, background: iconBg, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--icon, var(--navy))' }}>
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

// ── Section ───────────────────────────────────────────────────────────────────
function ReportSection({ title, sub, children }) {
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

const CARD_META = {
  '/reports/executive': { walkthrough: 'report-executive', icon: TrendingUp, titleKey: 'Executive Summary', subKey: 'Active members, churn, forecast, and conversion', iconBg: 'color-mix(in srgb, var(--navy) 8%, transparent)' },
  '/reports/churn': { walkthrough: 'report-churn', icon: TrendingDown, titleKey: 'Churn', subKey: 'Lapses, reactivations, and expiring coverage', iconBg: '#FEF2F2' },
  '/reports/forecast': { walkthrough: 'report-forecast', icon: Wallet, titleKey: 'Revenue Forecast', subKey: 'Collected revenue and a three-month average', iconBg: '#F0FFF4' },
  '/reports/cohorts': { walkthrough: 'report-cohorts', icon: Calendar, titleKey: 'Retention Cohorts', subKey: 'Share of each joining month still covered', iconBg: '#F0FFF4' },
  '/reports/attendance': { walkthrough: 'report-attendance', icon: Flame, titleKey: 'Attendance', subKey: 'Check-ins by weekday and hour', iconBg: '#FEF2F2' },
  '/reports/funnel': { walkthrough: 'report-funnel', icon: Magnet, titleKey: 'Conversion Funnel', subKey: 'Lead to member, drop-off, and revenue by source', iconBg: 'color-mix(in srgb, var(--navy) 8%, transparent)' },
  '/reports/guests': { walkthrough: 'report-guests', icon: Users, titleKey: 'Guest Members', subKey: 'Guest member list', iconBg: '#FEF2F2' },
  '/reports/expired': { walkthrough: 'report-members', icon: Calendar, titleKey: 'Members', subKey: 'Member records', iconBg: '#FEF2F2' },
  '/reports/pt': { walkthrough: 'report-pt', icon: Dumbbell, titleKey: 'PT Report', subKey: 'Every coach: sessions, packages sold, and client status', iconBg: '#FFF7ED' },
  '/sales/targets': { walkthrough: 'report-targets', icon: Target, titleKey: 'Targets', subKey: 'Revenue targets & performance', iconBg: '#F0FFF4' },
  '/sales/import': { walkthrough: 'report-import-members', icon: Download, titleKey: 'Import Members', subKey: 'Upload CSV of names & numbers', iconBg: 'color-mix(in srgb, var(--navy) 8%, transparent)' },
  '/reports/imported': { walkthrough: 'report-imported', icon: ClipboardList, titleKey: 'Imported Members', subKey: 'View all members added via CSV import', iconBg: 'color-mix(in srgb, var(--navy) 8%, transparent)' },
};

const SECTIONS = [
  {
    titleKey: 'Advanced analytics',
    subKey: 'Whole-gym figures from members, subscriptions, and check-ins',
    paths: ['/reports/executive', '/reports/churn', '/reports/forecast', '/reports/cohorts', '/reports/attendance', '/reports/funnel'],
  },
  {
    titleKey: 'Members',
    subKey: 'Member status and activity',
    paths: ['/reports/guests', '/reports/expired'],
  },
  {
    titleKey: 'Revenue & Performance',
    subKey: 'Targets and financial reports',
    paths: ['/reports/pt', '/sales/targets'],
  },
  {
    titleKey: 'Data',
    subKey: 'Import and manage bulk data',
    paths: ['/sales/import', '/reports/imported'],
  },
];

// ── Reports page ──────────────────────────────────────────────────────────────
export default function Reports() {
  const { t } = useI18n();
  usePageTitle(t('Reports'));
  const { user } = useAuth();
  const { hasFeature } = useTenant();
  const cards = new Set(reportCardsFor(user, hasFeature));

  return (
    <Layout>
      <PageHeader walkthrough="reports-header" title={t('Reports')} />
      <div className="page-wrap" data-walkthrough="reports-board" style={{ paddingTop: 24, paddingBottom: 40 }}>
        {SECTIONS.map((section) => {
          const visible = section.paths.filter((path) => cards.has(path));
          if (!visible.length) return null;
          return (
            <ReportSection key={section.titleKey} title={t(section.titleKey)} sub={t(section.subKey)}>
              {visible.map((path) => {
                const meta = CARD_META[path];
                return (
                  <ReportCard
                    key={path}
                    walkthrough={meta.walkthrough}
                    icon={meta.icon}
                    title={t(meta.titleKey)}
                    sub={t(meta.subKey)}
                    to={path}
                    iconBg={meta.iconBg}
                  />
                );
              })}
            </ReportSection>
          );
        })}
      </div>
    </Layout>
  );
}
