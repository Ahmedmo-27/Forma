import { useState, useCallback, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import { useAuth } from '../../context/AuthContext';
import { hasAccess } from '../../lib/access';
import { canSeeRoute } from '../../lib/canSeeRoute';
import { CONTRACT_REVIEW_ROLES } from '../../lib/roles';
import { useTenant } from '../../context/TenantContext';
import usePageTitle from '../../hooks/usePageTitle';
import useLocationEffect from '../../hooks/useLocationEffect';
import Layout from '../../components/Layout';
import DatePicker from '../../components/DatePicker';
import OnboardingChecklist from './OnboardingChecklist';
import { visibleOwnerQuickLinks } from './ownerQuickLinks';
import {
  PageHeader, Card, CardHeader, StatCard,
  Avatar, EmptyState, fmtDate, fmtTimeWithSeconds, toLocalDateString,
  DashboardSkeleton,
} from '../../components/ui';
import {
  getAllMembers,
  getSalesTeam,
  getCoachTeam,
  getRequests,
  getTodayCheckIns,
  getSalesManagerRevenue,
  getPackageExceptions,
  getContracts,
  getReceptionistTeam,
} from '../../api/endpoints';
import {
  Bell,
  Briefcase,
  CheckCircle2,
  ClipboardList,
  Dumbbell,
  LayoutDashboard,
  Monitor,
  Package,
  RefreshCw,
  Shield,
  TrendingUp,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { useI18n } from '../../i18n/useI18n';
import { tr } from '../../i18n/translate';
import { useFormat } from '../../i18n/useFormat';

const QUICK_LINK_UI = {
  executive: { labelKey: 'Executive Summary', icon: TrendingUp, accent: 'var(--navy)' },
  members: { labelKey: 'All Members', icon: Users, accent: 'var(--navy)' },
  sales_dashboard: { labelKey: 'Sales Dashboard', icon: LayoutDashboard, accent: 'var(--blue)' },
  packages: { labelKey: 'Packages', icon: Package, accent: 'var(--green)' },
  transfer: { labelKey: 'Transfer', icon: RefreshCw, accent: 'var(--amber)' },
  contracts: { labelKey: 'Contracts', icon: ClipboardList, accent: 'var(--sky)' },
  revenue: { labelKey: 'Revenue', icon: Wallet, accent: 'var(--green)' },
  package_requests: { labelKey: 'Pkg Requests', icon: Bell, accent: 'var(--amber)' },
  check_in: { labelKey: 'Check-In', icon: CheckCircle2, accent: 'var(--green)' },
  role_access: { labelKey: 'Role Access', icon: Shield, accent: 'var(--navy)' },
};

function _monthStart() {
  return `${toLocalDateString().slice(0, 7)}-01`;
}
const TODAY = toLocalDateString();

export default function OwnerDashboard() {
  const { t } = useI18n();
  const { fmtNumber: fmt, fmtDate: fmtLocaleDate } = useFormat();
  usePageTitle(t('Owner Dashboard'));
  const { user } = useAuth();
  const { hasFeature, branding, tenant } = useTenant();
  const gymName = branding?.displayName || tenant?.name || t('your gym');
  const navigate = useNavigate();

  const [selectedDate, setSelectedDate] = useState(TODAY);
  const [loading, setLoading]       = useState(true);
  const [dayLoading, setDayLoading] = useState(false);
  const [members, setMembers]       = useState([]);
  const [salesTeam, setSalesTeam]   = useState([]);
  const [coachTeam, setCoachTeam]   = useState([]);
  const [receptionists, setReceptionists] = useState([]);
  const [requests, setRequests]     = useState([]);
  const [checkIns, setCheckIns]     = useState([]);
  const [revenue, setRevenue]       = useState(null);
  const [pendingCount, setPendingCount] = useState(0);
  const [pendingContractsCount, setPendingContractsCount] = useState(0);
  const [recentContracts, setRecentContracts] = useState([]);
  const [showActivity, setShowActivity] = useState(false);

  const isToday = selectedDate === TODAY;
  const selectedDateRef = useRef(selectedDate);
  selectedDateRef.current = selectedDate;

  const loadDayMetrics = useCallback(async (date) => {
    setDayLoading(true);
    try {
      const [ciRes, revRes] = await Promise.allSettled([
        getTodayCheckIns({ from: date, to: date }),
        getSalesManagerRevenue({ date }),
      ]);
      if (ciRes.status === 'fulfilled') setCheckIns(ciRes.value.data.checkIns ?? []);
      if (revRes.status === 'fulfilled') setRevenue(revRes.value.data);
    } finally {
      setDayLoading(false);
    }
  }, []);

  const canApproveRequests = hasAccess(user, 'approve_requests');

  const load = useCallback(async (attempt = 0) => {
    const date = selectedDateRef.current;
    const coachingEnabled = hasFeature('coaching');
    setLoading(true);
    try {
      const results = await Promise.allSettled([
        getAllMembers({ limit: 10000 }),
        getSalesTeam(),
        coachingEnabled ? getCoachTeam() : Promise.resolve({ data: { team: [] } }),
        getReceptionistTeam(),
        canApproveRequests
          ? getRequests(undefined, { skipGlobalError: true })
          : Promise.resolve(null),
        getTodayCheckIns({ from: date, to: date }),
        getSalesManagerRevenue({ date }),
        getPackageExceptions({ status: 'pending', page: 1, limit: 1 }),
        getContracts({ page: 1, limit: 5 }),
      ]);

      // If everything failed on first attempt, wait and retry once (Atlas cold-start)
      const attempted = results.filter((_, i) => !(i === 4 && !canApproveRequests));
      if (attempt === 0 && attempted.length && attempted.every(r => r.status === 'rejected')) {
        await new Promise(res => setTimeout(res, 3000));
        return load(1);
      }

      const [mRes, stRes, ctRes, rRes, reqRes, ciRes, revRes, pkgRes, contractRes] = results;

      if (mRes.status === 'fulfilled')   setMembers(mRes.value.data.members ?? []);
      if (stRes.status === 'fulfilled')  setSalesTeam(stRes.value.data.team ?? []);
      if (ctRes.status === 'fulfilled')  setCoachTeam((ctRes.value.data.team ?? []).filter(u => u.role === 'Coach'));
      if (rRes.status === 'fulfilled')   setReceptionists(rRes.value.data.team ?? []);
      if (canApproveRequests && reqRes.status === 'fulfilled') {
        setRequests(reqRes.value.data.requests ?? []);
      } else {
        setRequests([]);
      }
      if (ciRes.status === 'fulfilled')  setCheckIns(ciRes.value.data.checkIns ?? []);
      if (revRes.status === 'fulfilled') setRevenue(revRes.value.data);
      if (pkgRes.status === 'fulfilled') setPendingCount(pkgRes.value.data.pagination?.total ?? 0);
      if (contractRes.status === 'fulfilled') {
        setRecentContracts(contractRes.value.data.contracts ?? []);
        setPendingContractsCount(contractRes.value.data.pendingReviewCount ?? 0);
      }
    } catch {
      toast.error(t('Failed to load dashboard data'));
    } finally {
      setLoading(false);
    }
  }, [t, hasFeature, canApproveRequests]);

  useLocationEffect(() => { load(); }, [load]);

  const onSelectDate = (next) => {
    const date = next || TODAY;
    if (date === selectedDate) return;
    setSelectedDate(date);
    loadDayMetrics(date);
  };

  // derived stats
  const _activeMembers  = members.filter(m => m.status === 'active').length;
  const _frozenMembers  = members.filter(m => m.status === 'frozen').length;
  const _expiredMembers = members.filter(m => m.status === 'expired').length;
  const _guestMembers   = members.filter(m => m.status === 'guest').length;
  const pendingReqs    = requests.filter(r => r.status === 'pending').length;
  const salesReps      = salesTeam.filter(u => u.role === 'Sales');
  const monthKey       = selectedDate.slice(0, 7);
  const monthRevenue   = revenue?.monthlyBreakdown?.find(m => m.month === monthKey)?.revenue ?? 0;
  const dayRevenue     = revenue?.selectedDateRevenue ?? (isToday ? revenue?.todayRevenue ?? 0 : 0);
  const shortDateLabel = fmtLocaleDate(`${selectedDate}T12:00:00`, { day: 'numeric', month: 'short', year: 'numeric' });
  const revenueLabel   = isToday ? t("Today's Revenue") : t('Revenue on {date}', { date: shortDateLabel });
  const checkInsLabel  = isToday ? t("Today's Check-Ins") : t('Check-Ins');
  const checkInsTitle  = isToday
    ? t("Today's Check-Ins ({count})", { count: checkIns.length })
    : t('{label} ({count})', { label: t('Check-Ins'), count: checkIns.length });
  const checkInsEmpty  = isToday ? t('No check-ins yet today') : t('No check-ins in this period');

  // expiring this week (relative to the selected day)
  const viewDay = new Date(`${selectedDate}T12:00:00`);
  const weekFromView = new Date(viewDay.getTime() + 7 * 86400000);
  const expiringSoon = members.filter(m => {
    const sub = m.subscriptions?.at(-1);
    if (!sub?.endDate || m.status !== 'active') return false;
    const end = new Date(sub.endDate);
    return end >= viewDay && end <= weekFromView;
  });

  const firstName = user?.name?.split(' ')[0] ?? t('there');
  const canOpenContracts = canSeeRoute(user, hasFeature, '/accounting/contract-history');
  const canReviewContracts = CONTRACT_REVIEW_ROLES.has(user?.role) && canOpenContracts;

  const quickLinks = visibleOwnerQuickLinks(user, hasFeature).map((link) => {
    const ui = QUICK_LINK_UI[link.key];
    return {
      to: link.to,
      label: t(ui.labelKey),
      icon: ui.icon,
      accent: ui.accent,
    };
  });

  return (
    <Layout>
      <PageHeader walkthrough="owner-dash-header" title={t('Dashboard')}>
        <div className="owner-dash-date" style={{ minWidth: 168 }}>
          <DatePicker
            value={selectedDate}
            max={TODAY}
            onChange={(e) => onSelectDate(e.target.value)}
            fieldStyle={{ marginBottom: 0 }}
          />
        </div>
      </PageHeader>

      <div className="page-wrap" data-walkthrough="owner-dash-board" style={{ paddingTop: 20, paddingBottom: 32 }}>
        {loading ? (
          <DashboardSkeleton stats={6} listRows={5} />
        ) : (
          <>
            {/* Welcome banner */}
            <Card style={{ background: 'linear-gradient(135deg, var(--navy) 0%, #1e3a5f 100%)', border: 'none', color: '#fff', marginBottom: 20 }}>
              <p style={{ fontSize: 13, color: 'rgba(255,255,255,0.6)', marginBottom: 4 }}>{t('Welcome back')}</p>
              <h2 style={{ fontSize: 22, fontWeight: 800, letterSpacing: '-0.3px', marginBottom: 8 }}>{firstName}</h2>
              <p style={{ fontSize: 13, color: 'rgba(255,255,255,0.75)', lineHeight: 1.5, maxWidth: 560 }}>
                {t('Full overview of {gymName} — members, sales, coaches, packages and revenue all in one place.', { gymName })}
              </p>
            </Card>

            <OnboardingChecklist user={user} />

            {/* KPI row */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 140px), 1fr))', gap: 12, marginBottom: 20 }}>
              <StatCard label={t('Total Members')}    value={members.length}   color="brand"    onClick={hasAccess(user, 'members') ? () => navigate('/members') : undefined} />
              <div style={{ opacity: dayLoading ? 0.55 : 1, transition: 'opacity 0.15s' }}>
                <StatCard label={revenueLabel}  value={t('{amount} EGP', { amount: fmt(dayRevenue) })} color="success" onClick={hasAccess(user, 'targets') ? () => navigate('/sales/targets') : undefined} />
              </div>
              <div style={{ opacity: dayLoading ? 0.55 : 1, transition: 'opacity 0.15s' }}>
                <StatCard label={t('This Month')}       value={t('{amount} EGP', { amount: fmt(monthRevenue) })}             color="brand"   onClick={hasAccess(user, 'targets') ? () => navigate('/sales/targets') : undefined} />
              </div>
              <StatCard label={t('Pending Packages')} value={pendingCount}     color={pendingCount > 0 ? 'warning' : 'default'} onClick={hasAccess(user, 'package_approvals') ? () => navigate('/accounting/package-requests') : undefined} />
              {canReviewContracts && (
                <StatCard label={t('Pending Contracts')} value={pendingContractsCount} color={pendingContractsCount > 0 ? 'warning' : 'default'} onClick={() => navigate('/accounting/contract-history')} />
              )}
              <StatCard label={t('Pending Requests')} value={pendingReqs}      color={pendingReqs > 0 ? 'warning' : 'default'}  onClick={hasAccess(user, 'approve_requests') ? () => navigate('/sales/requests') : undefined} />
              <div style={{ opacity: dayLoading ? 0.55 : 1, transition: 'opacity 0.15s' }}>
                <StatCard label={checkInsLabel} value={checkIns.length} color="blue"    onClick={() => setShowActivity(true)} />
              </div>
            </div>

            {/* Main grid */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 300px), 1fr))', gap: 16, marginBottom: 20 }}>

              {/* Expiring soon */}
              <Card noPad>
                <div style={{ padding: '12px 18px', borderBottom: '1px solid var(--border)', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--t1)' }}>{t('Expiring This Week ({count})', { count: expiringSoon.length })}</span>
                  {expiringSoon.length > 0 && (
                    <span style={{ fontSize: 11, background: 'var(--red-bg)', color: 'var(--red)', border: '1px solid var(--red-bd)', padding: '2px 8px', borderRadius: 4, fontWeight: 600 }}>
                      {t('Needs Renewal')}
                    </span>
                  )}
                </div>
                {expiringSoon.length === 0 ? (
                  <EmptyState icon={CheckCircle2} message={t('No members expiring this week')} />
                ) : (
                  <div style={{ maxHeight: 300, overflowY: 'auto' }}>
                    {expiringSoon.slice(0, 10).map(m => {
                      const sub = m.subscriptions?.at(-1);
                      return (
                        <div key={m._id} onClick={() => navigate(`/members/${m.systemId}`)}
                          style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 18px', borderBottom: '1px solid var(--border)', cursor: 'pointer' }}
                          onMouseEnter={e => e.currentTarget.style.background = 'var(--bg)'}
                          onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
                        >
                          <Avatar name={m.name} size="sm" />
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--t1)' }}>{m.name}</div>
                            <div style={{ fontSize: 11, color: 'var(--t4)' }}><span dir="ltr" style={{ unicodeBidi: 'isolate' }}>#{m.systemId}</span></div>
                          </div>
                          <div style={{ textAlign: 'end', flexShrink: 0 }}>
                            <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--red)' }}>{t('Expires {date}', { date: fmtDate(sub?.endDate) })}</div>
                            <div style={{ fontSize: 11, color: 'var(--t4)' }}>{sub?.package?.name}</div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </Card>

              {/* Recent contracts */}
              <Card noPad>
                <div style={{ padding: '12px 18px', borderBottom: '1px solid var(--border)', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--t1)' }}>{t('Recent Contracts')}</span>
                  <span onClick={() => navigate('/accounting/contract-history')} style={{ fontSize: 11, color: 'var(--blue)', cursor: 'pointer', fontWeight: 600 }}>{t('View all')} <span className="rtl-flip" style={{ display: 'inline-block' }}>→</span></span>
                </div>
                {recentContracts.length === 0 ? (
                  <EmptyState message={t('No contracts yet')} />
                ) : (
                  <div style={{ maxHeight: 300, overflowY: 'auto' }}>
                    {recentContracts.map(c => (
                      <div key={c._id} onClick={() => navigate(`/members/${c.member?.systemId ?? c.member?._id}`)}
                        style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 18px', borderBottom: '1px solid var(--border)', cursor: 'pointer' }}
                        onMouseEnter={e => e.currentTarget.style.background = 'var(--bg)'}
                        onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
                      >
                        <Avatar name={c.member?.name ?? '?'} size="sm" />
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--t1)' }}>{c.member?.name}</div>
                          <div style={{ fontSize: 11, color: 'var(--t4)' }}>{c.package?.name} · {fmtDate(c.startDate)}</div>
                        </div>
                        <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--green)', flexShrink: 0 }}>
                          {t('{amount} EGP', { amount: fmt(c.netPaid ?? c.pricePaid) })}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </Card>
            </div>

            {/* Team summary + quick links */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 300px), 1fr))', gap: 16 }}>

              {/* Team overview */}
              <Card>
                <CardHeader title={t('Team Overview')}>
                  {hasAccess(user, 'teams_overview') && (
                    <span onClick={() => navigate('/owner/teams')} style={{ fontSize: 11, color: 'var(--blue)', cursor: 'pointer', fontWeight: 600 }}>{t('Manage')} <span className="rtl-flip" style={{ display: 'inline-block' }}>→</span></span>
                  )}
                </CardHeader>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {[
                    { label: tr('Sales Reps'),    count: salesReps.length,        icon: Briefcase, route: '/owner/teams' },
                    { label: tr('Coaches'),       count: coachTeam.length,        icon: Dumbbell, route: '/owner/teams' },
                    { label: tr('Receptionists'), count: receptionists.length,    icon: Monitor, route: '/owner/teams' },
                  ].map(row => {
                    const TeamIcon = row.icon;
                    return (
                    <div key={row.label} onClick={hasAccess(user, 'teams_overview') ? () => navigate(row.route) : undefined}
                      style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 12px', background: 'var(--bg)', borderRadius: 6, border: '1px solid var(--border)', cursor: hasAccess(user, 'teams_overview') ? 'pointer' : 'default' }}
                      onMouseEnter={e => e.currentTarget.style.borderColor = 'var(--navy)'}
                      onMouseLeave={e => e.currentTarget.style.borderColor = 'var(--border)'}
                    >
                      <span style={{ display: 'flex', color: 'var(--icon, var(--navy))' }}><TeamIcon size={20} aria-hidden /></span>
                      <span style={{ flex: 1, fontSize: 13, fontWeight: 600, color: 'var(--t1)' }}>{t(row.label)}</span>
                      <span style={{ fontSize: 18, fontWeight: 800, color: 'var(--navy)' }}>{row.count}</span>
                    </div>
                  );})}
                </div>
              </Card>

              {/* Quick links — only routes the user can open (role, access key, and plan feature) */}
              {quickLinks.length > 0 && (
              <Card>
                <CardHeader title={t('Quick Links')} />
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                  {quickLinks.map(q => {
                    const LinkIcon = q.icon;
                    return (
                    <button key={q.to} onClick={() => navigate(q.to)} style={{
                      background: 'var(--bg)', border: '1px solid var(--border)',
                      borderInlineStart: `3px solid ${q.accent}`, borderRadius: 7,
                      padding: '12px 14px', textAlign: 'start', cursor: 'pointer',
                      fontFamily: 'inherit', transition: 'box-shadow 0.12s',
                    }}
                      onMouseEnter={e => e.currentTarget.style.boxShadow = '0 2px 8px rgba(15,23,42,0.08)'}
                      onMouseLeave={e => e.currentTarget.style.boxShadow = 'none'}
                    >
                      <div style={{ marginBottom: 4, color: 'var(--icon, var(--navy))' }}><LinkIcon size={18} aria-hidden /></div>
                      <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--t1)' }}>{q.label}</div>
                    </button>
                  );})}
                </div>
              </Card>
              )}
            </div>
          </>
        )}
      </div>

      {/* Today's check-ins popup */}
      {showActivity && (
        <div onClick={() => setShowActivity(false)} className="modal-backdrop-in" style={{
          position: 'fixed', inset: 0, zIndex: 200,
          background: 'rgba(15,23,42,0.6)', backdropFilter: 'blur(3px)',
          display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20,
        }}>
          <div onClick={e => e.stopPropagation()} className="modal-panel-in" style={{
            background: 'var(--card)', borderRadius: 10, border: '1px solid var(--border)',
            width: '100%', maxWidth: 500, maxHeight: '80svh', overflowY: 'auto',
            boxShadow: '0 12px 40px rgba(15,23,42,0.18)',
          }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '14px 18px', borderBottom: '1px solid var(--border)', position: 'sticky', top: 0, background: 'var(--card)', zIndex: 1 }}>
              <h2 style={{ fontSize: 14, fontWeight: 700, color: 'var(--t1)' }}>{checkInsTitle}</h2>
              <button type="button" onClick={() => setShowActivity(false)} aria-label={t('Close')} style={{ background: 'none', border: '1px solid var(--border)', borderRadius: 5, width: 26, height: 26, cursor: 'pointer', color: 'var(--t3)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><X size={14} aria-hidden /></button>
            </div>
            {checkIns.length === 0 ? (
              <div style={{ padding: '40px 20px', textAlign: 'center' }}>
                <p style={{ fontSize: 14, color: 'var(--t3)' }}>{checkInsEmpty}</p>
              </div>
            ) : (
              <div>
                {checkIns.map((entry, i) => (
                  <div key={entry._id ?? i}
                    onClick={() => { setShowActivity(false); navigate(`/members/${entry.member.systemId}`); }}
                    style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '12px 18px', borderBottom: '1px solid var(--border)', cursor: 'pointer' }}
                    onMouseEnter={e => e.currentTarget.style.background = 'var(--bg)'}
                    onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
                  >
                    <Avatar name={entry.member.name} size="sm" />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--t1)' }}>{entry.member.name}</div>
                      <div style={{ fontSize: 11, color: 'var(--t4)' }}><span dir="ltr" style={{ unicodeBidi: 'isolate' }}>#{entry.member.systemId}</span></div>
                    </div>
                    <div style={{ textAlign: 'end', flexShrink: 0 }}>
                      <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--t2)' }}>
                        {fmtTimeWithSeconds(entry.time)}
                      </div>
                      {entry.checkedInBy?.name && (
                        <div style={{ fontSize: 10, color: 'var(--t4)' }}>{t('by {name}', { name: entry.checkedInBy.name })}</div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </Layout>
  );
}
