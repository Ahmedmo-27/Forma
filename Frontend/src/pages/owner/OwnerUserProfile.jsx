import { useState, useCallback } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import usePageTitle from '../../hooks/usePageTitle';
import useLocationEffect from '../../hooks/useLocationEffect';
import Layout from '../../components/Layout';
import {
  PageHeader, Card, Spinner, Avatar, Badge,
  EmptyState, Table, fmtDate, Btn, Skeleton, Modal, PasswordInput,
} from '../../components/ui';
import { getUserById, getSalesProfile, getCoachProfile, resetUserPassword, resendStaffInvite, updateSalesRepTarget } from '../../api/endpoints';
import PtClientsTable from '../../components/coach/PtClientsTable';
import UserAreaAccess from '../../components/UserAreaAccess';
import ChangeRoleField from '../../components/ChangeRoleField';
import StaffRestrictionControls from '../../components/StaffRestrictionControls';
import { KeyRound, Mail, Phone, Send } from 'lucide-react';
import { tr } from '../../i18n/translate';
import { useI18n } from '../../i18n/useI18n';
import { useFormat } from '../../i18n/useFormat';
import { useAuth } from '../../context/AuthContext';
import { getPasswordStrengthError, PASSWORD_REQUIREMENTS_HINT } from '../../lib/validation';

const FILTER_LABELS = {
  all: tr('All'),
  active: tr('Active'),
  frozen: tr('Frozen'),
  expired: tr('Expired'),
  guest: tr('Guest'),
  transferred: tr('Transferred'),
  interested: tr('Interested'),
  'not interested': tr('Not interested'),
};

// ── Role badge colour map ─────────────────────────────────────────────────────
const ROLE_COLOUR = {
  'Sales':          { bg: '#eff6ff', color: '#2563eb', border: '#bfdbfe' },
  'Sales Manager':  { bg: '#f0fdf4', color: '#16a34a', border: '#bbf7d0' },
  'Coach':          { bg: '#fff7ed', color: '#ea580c', border: '#fed7aa' },
  'Head Coach':  { bg: '#fdf4ff', color: '#9333ea', border: '#e9d5ff' },
  'Accountant':     { bg: '#f0fdf4', color: '#0f766e', border: '#99f6e4' },
  'Receptionist': { bg: 'var(--slate-bg)', color: 'var(--slate)', border: 'var(--slate-bd)' },
  'Retail':         { bg: '#fff7ed', color: '#c2410c', border: '#fed7aa' },
  'General Manager': { bg: '#f5f3ff', color: '#6d28d9', border: '#ddd6fe' },
};

export default function OwnerUserProfile() {
  const { t } = useI18n();
  const { fmtNumber } = useFormat();
  const { user: currentUser } = useAuth();
  const { id } = useParams();
  const navigate = useNavigate();

  const [profile, setProfile]   = useState(null);   // { user, stats, members }
  const [loading, setLoading]   = useState(true);
  const [tab, setTab]           = useState('members');
  const [filter, setFilter]     = useState('all');

  // Sales Manager team target (Owner / GM only)
  const [targetInput, setTargetInput] = useState('');
  const [savingTarget, setSavingTarget] = useState(false);

  // Reset Password
  const [showResetPwd, setShowResetPwd] = useState(false);
  const [newPwd,       setNewPwd]       = useState('');
  const [confirmPwd,   setConfirmPwd]   = useState('');
  const [resettingPwd, setResettingPwd] = useState(false);
  const [resendingInvite, setResendingInvite] = useState(false);

  usePageTitle(profile?.user?.name ?? t('User Profile'));

  // ── Fetch profile ─────────────────────────────────────────────────────────
  const load = useCallback(async () => {
    setLoading(true);
    try {
      // First get the base user to know their role
      const baseRes = await getUserById(id);
      const user = baseRes.data;

      // Then get enriched profile if available
      let enriched = { user, stats: null, members: [] };
      try {
        if (['Sales', 'Sales Manager'].includes(user.role)) {
          const r = await getSalesProfile(id);
          enriched = r.data;
        } else if (['Coach', 'Head Coach'].includes(user.role)) {
          const r = await getCoachProfile(id);
          enriched = r.data;
        }
      } catch {
        // enriched profile not available for this role — use base user
      }

      setProfile(enriched);
      setTargetInput(String(enriched?.user?.monthlyTarget ?? 0));
    } catch {
      toast.error(t('Failed to load user profile.'));
      navigate('/owner/teams');
    } finally {
      setLoading(false);
    }
  }, [id, navigate, t]);

  useLocationEffect(() => { load(); }, [load]);

  // ── Derived values ────────────────────────────────────────────────────────
  const user    = profile?.user;
  const stats   = profile?.stats;
  const members = profile?.members ?? [];

  const isSales = ['Sales', 'Sales Manager'].includes(user?.role);
  const isCoach = ['Coach', 'Head Coach'].includes(user?.role);
  const ptClients = isCoach ? members.filter(m => m.pt) : [];
  const isSalesManager = user?.role === 'Sales Manager';
  const canEditTarget = isSales && ['Owner', 'General Manager'].includes(currentUser?.role);
  const targetLabel = isSalesManager ? t('Team Target') : t('Monthly Target');
  const salesTargetPct = (isSales && user?.monthlyTarget > 0)
    ? Math.min(100, Math.round(((stats?.monthlyRevenue ?? 0) / user.monthlyTarget) * 100))
    : null;

  const handleSaveTarget = async () => {
    const target = Number(targetInput);
    if (isNaN(target) || target < 0) {
      toast.error(t('Target must be a number >= 0'));
      return;
    }
    setSavingTarget(true);
    try {
      await updateSalesRepTarget(id, target);
      toast.success(t('Target updated'));
      await load();
    } catch (e) {
      toast.error(e.response?.data?.message || t('Failed to update target'));
    } finally {
      setSavingTarget(false);
    }
  };

  const filtered = (() => {
    if (filter === 'all') return members;
    if (isSales) return members.filter(m => m.status === filter);
    if (isCoach) return members.filter(m => m.couch_subscription_status === filter);
    return members;
  })();

  const statusFilters = isSales
    ? ['all', 'active', 'frozen', 'expired', 'guest']
    : isCoach
    ? ['all', 'active', 'transferred', 'expired', 'interested', 'not interested']
    : ['all'];

  const roleColor = ROLE_COLOUR[user?.role] ?? { bg: 'var(--bg)', color: 'var(--t2)', border: 'var(--border)' };

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <Layout>
      <PageHeader
        walkthrough="roster-profile-header"
        title={loading ? t('Loading…') : (user?.name ?? t('Profile'))}
        backTo="/owner/teams"
        backLabel={t('Teams')}
      >
        {!loading && profile?.user && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {profile.user.email && (
              <Btn
                variant="outline"
                size="sm"
                disabled={resendingInvite}
                onClick={async () => {
                  setResendingInvite(true);
                  try {
                    const res = await resendStaffInvite(id);
                    const mail = res.data?.mail;
                    if (mail?.sent) {
                      toast.success(t('Invite email sent'));
                    } else if (mail?.skipped) {
                      toast.success(t('Invite reissued'));
                      toast(t('Invite created, but email was not sent (mail not configured).'));
                    } else {
                      toast.success(t('Invite reissued'));
                      toast(t('Invite created, but the email failed to send. You can set a password for them instead.'));
                    }
                  } catch (e) {
                    toast.error(e.response?.data?.message ?? t('Could not resend invite'));
                  } finally {
                    setResendingInvite(false);
                  }
                }}
              >
                {resendingInvite ? <Spinner size="sm" /> : <><Send size={14} aria-hidden /> {t('Resend invite')}</>}
              </Btn>
            )}
            <Btn variant="outline" size="sm" onClick={() => { setNewPwd(''); setConfirmPwd(''); setShowResetPwd(true); }}>
              <KeyRound size={14} aria-hidden /> {t('Reset Password')}
            </Btn>
          </div>
        )}
      </PageHeader>

      <div className="page-wrap" data-walkthrough="staff-body" style={{ paddingTop: 20, paddingBottom: 32 }}>
        {loading ? (
          <ProfileSkeleton />
        ) : (
          <>
            {/* ── Profile header ──────────────────────────────────── */}
            <Card style={{ marginBottom: 16 }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-start', gap: 16, marginBottom: stats ? 20 : 0 }}>
                <Avatar name={user?.name} size="lg" photo={user?.photo} />

                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, marginBottom: 6 }}>
                    <h2 style={{ fontSize: 17, fontWeight: 800, color: 'var(--t1)', margin: 0 }}>
                      {user?.name}
                    </h2>

                    {/* Role badge */}
                    <span style={{
                      fontSize: 12, fontWeight: 600,
                      background: roleColor.bg, color: roleColor.color,
                      border: `1px solid ${roleColor.border}`,
                      padding: '2px 10px', borderRadius: 4,
                    }}>
                      {t(user?.role ?? '')}
                    </span>
                  </div>

                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, fontSize: 12, color: 'var(--t3)', marginBottom: 8 }}>
                    {user?.email && <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><Mail size={12} aria-hidden /> <span dir="ltr">{user.email}</span></span>}
                    {user?.mobile_number && <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><Phone size={12} aria-hidden /> <span dir="ltr">{user.mobile_number}</span></span>}
                    <span>{t('Joined {date}', { date: fmtDate(user?.createdAt) })}</span>
                  </div>
                  <div style={{ maxWidth: 420, marginTop: 4 }}>
                    <ChangeRoleField
                      userId={id}
                      currentRole={user?.role}
                      label={t('Change role')}
                      onChanged={() => load()}
                    />
                  </div>
                  <div style={{ marginTop: 12, maxWidth: 480 }}>
                    <StaffRestrictionControls
                      staff={user}
                      currentUser={currentUser}
                      onUpdated={(next) => setProfile((prev) => (prev ? { ...prev, user: { ...prev.user, ...next } } : prev))}
                    />
                  </div>
                </div>
              </div>

              {/* ── Stats strip ─────────────────────────────────────── */}
              {stats && isSales && (
                <div className="grid-stats-5" style={{ background: 'var(--border)', borderRadius: 6, overflow: 'hidden' }}>
                  {[
                    { l: tr('Total'),   v: stats.total,   c: 'var(--navy)' },
                    { l: tr('Active'),  v: stats.active,  c: 'var(--green)' },
                    { l: tr('Frozen'),  v: stats.frozen,  c: 'var(--sky)' },
                    { l: tr('Expired'), v: stats.expired, c: 'var(--red)' },
                    { l: tr('Guests'),  v: stats.guests,  c: 'var(--t3)' },
                  ].map(s => (
                    <div key={s.l} style={{ background: 'var(--card)', padding: '10px 0', textAlign: 'center' }}>
                      <div style={{ fontSize: 20, fontWeight: 800, color: s.c }}>{s.v ?? 0}</div>
                      <div style={{ fontSize: 9, color: 'var(--t4)', textTransform: 'uppercase', letterSpacing: '0.4px', marginTop: 2 }}>{t(s.l)}</div>
                    </div>
                  ))}
                </div>
              )}

              {/* Sales / Sales Manager monthly target — Owner / GM */}
              {isSales && (
                <div style={{ marginTop: stats ? 16 : 0 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                    <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--t4)', textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                      {targetLabel}
                    </span>
                    {salesTargetPct !== null && (
                      <span dir="ltr" style={{ fontSize: 12, fontWeight: 700, color: salesTargetPct >= 100 ? 'var(--green)' : 'var(--t2)', unicodeBidi: 'isolate' }}>
                        EGP {fmtNumber(stats?.monthlyRevenue ?? 0)} / {fmtNumber(user.monthlyTarget)} — {salesTargetPct}%
                      </span>
                    )}
                  </div>
                  {canEditTarget ? (
                    <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: salesTargetPct !== null ? 10 : 0 }}>
                      <input
                        type="number"
                        min="0"
                        value={targetInput}
                        onChange={(e) => setTargetInput(e.target.value)}
                        style={{ flex: 1, padding: '6px 10px', fontSize: 13, border: '1px solid var(--border)', borderRadius: 5, fontFamily: 'inherit' }}
                        placeholder={isSalesManager ? t('Monthly team target (EGP)') : t('Monthly target (EGP)')}
                      />
                      <Btn size="sm" onClick={handleSaveTarget} disabled={savingTarget}>
                        {savingTarget ? <Spinner size="sm" /> : t('Save')}
                      </Btn>
                    </div>
                  ) : user?.monthlyTarget > 0 ? (
                    <div style={{ fontSize: 12, color: 'var(--t3)', marginBottom: 10 }}>
                      {t('Target: EGP {amount}', { amount: fmtNumber(user.monthlyTarget) })}
                    </div>
                  ) : null}
                  {salesTargetPct !== null && (
                    <div style={{ height: 6, background: 'var(--bg)', borderRadius: 3, border: '1px solid var(--border)', overflow: 'hidden' }}>
                      <div style={{
                        height: '100%', width: `${salesTargetPct}%`, borderRadius: 3,
                        background: salesTargetPct >= 100 ? 'var(--green)' : salesTargetPct >= 60 ? 'var(--blue)' : 'var(--amber)',
                        transition: 'width 0.5s ease',
                      }} />
                    </div>
                  )}
                  {canEditTarget && isSalesManager && (
                    <div style={{ fontSize: 11, color: 'var(--t4)', marginTop: 8 }}>
                      {t('Progress includes all sales reps plus this manager’s own sales.')}
                    </div>
                  )}
                </div>
              )}

              {stats && isCoach && (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 100px), 1fr))', gap: 1, background: 'var(--border)', borderRadius: 6, overflow: 'hidden' }}>
                  {[
                    { l: tr('Total'),       v: stats.total,             c: 'var(--navy)' },
                    { l: tr('Active'),      v: stats.active,            c: 'var(--green)' },
                    { l: tr('Transferred'), v: stats.transferred,       c: 'var(--sky)' },
                    { l: tr('PT Total'),    v: stats.totalPTSessions,   c: 'var(--blue)' },
                    { l: tr('PT Used'),     v: stats.usedPTSessions,    c: 'var(--amber)' },
                    { l: tr('This Month'),  v: stats.monthlyPTSessions, c: 'var(--navy)' },
                  ].map(s => (
                    <div key={s.l} style={{ background: 'var(--card)', padding: '10px 0', textAlign: 'center' }}>
                      <div style={{ fontSize: 20, fontWeight: 800, color: s.c }}>{s.v ?? 0}</div>
                      <div style={{ fontSize: 9, color: 'var(--t4)', textTransform: 'uppercase', letterSpacing: '0.4px', marginTop: 2 }}>{t(s.l)}</div>
                    </div>
                  ))}
                </div>
              )}
            </Card>

            <div data-walkthrough="roster-access">
              <UserAreaAccess target={user} />
            </div>

            {/* ── Members tab (only for Sales & Coach roles) ──────── */}
            {(isSales || isCoach) && (
              <>
                {/* Tab bar */}
                <div style={{ display: 'flex', borderBottom: '1px solid var(--border)', marginBottom: 16 }}>
                  {[
                    { id: 'members', label: t('Members ({count})', { count: members.length }) },
                    ...(isCoach ? [{ id: 'pt', label: t('PT Clients ({count})', { count: ptClients.length }) }] : []),
                  ].map(tabItem => (
                    <button key={tabItem.id} onClick={() => setTab(tabItem.id)} style={{
                      padding: '8px 18px', background: 'none', border: 'none',
                      borderBottom: `2px solid ${tab === tabItem.id ? 'var(--navy)' : 'transparent'}`,
                      marginBottom: -1,
                      color: tab === tabItem.id ? 'var(--t1)' : 'var(--t3)',
                      fontSize: 13, fontWeight: tab === tabItem.id ? 700 : 400,
                      cursor: 'pointer', fontFamily: 'inherit',
                    }}>{tabItem.label}</button>
                  ))}
                </div>

                {isCoach && tab === 'pt' ? <PtClientsTable clients={ptClients} /> : (
                <div data-walkthrough="roster-members" style={{
                  background: 'var(--card)', border: '1px solid var(--border)',
                  borderRadius: 8, overflow: 'hidden',
                }}>
                  {/* Filter + header */}
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 18px', borderBottom: '1px solid var(--border)', flexWrap: 'wrap', gap: 8 }}>
                    <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--t1)' }}>
                      {filter !== 'all'
                        ? t('Assigned Members ({count} of {total})', { count: filtered.length, total: members.length })
                        : t('Assigned Members ({count})', { count: filtered.length })}
                    </span>
                    <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                      {statusFilters.map(s => (
                        <button key={s} onClick={() => setFilter(s)} style={{
                          padding: '4px 10px', borderRadius: 4, fontSize: 11, fontWeight: 600,
                          background: filter === s ? 'var(--navy)' : '#fff',
                          border: `1px solid ${filter === s ? 'var(--navy)' : 'var(--border-md)'}`,
                          color: filter === s ? '#fff' : 'var(--t3)',
                          cursor: 'pointer', fontFamily: 'inherit', textTransform: 'capitalize',
                        }}>{FILTER_LABELS[s] ? t(FILTER_LABELS[s]) : s}</button>
                      ))}
                    </div>
                  </div>

                  {filtered.length === 0 ? (
                    <EmptyState message={t('No members match this filter')} />
                  ) : isSales ? (
                    <Table headers={[t('ID'), t('Name'), t('Phone'), t('Status'), t('Package'), t('Expires')]}>
                      {filtered.map(m => {
                        const sub = m.subscriptions?.at(-1);
                        return (
                          <tr key={m._id}
                            onClick={() => navigate(`/members/${m.systemId}`)}
                            style={{ cursor: 'pointer', borderBottom: '1px solid var(--border)' }}
                            onMouseEnter={e => e.currentTarget.style.background = 'var(--bg)'}
                            onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
                          >
                            <td style={{ padding: '10px 14px', fontSize: 11, color: 'var(--t4)', fontFamily: 'monospace' }}>#{m.systemId}</td>
                            <td style={{ padding: '10px 14px' }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                <Avatar name={m.name} size="sm" />
                                <span style={{ fontSize: 13, fontWeight: 600 }}>{m.name}</span>
                              </div>
                            </td>
                            <td style={{ padding: '10px 14px', fontSize: 12, color: 'var(--t3)' }}><span dir="ltr" style={{ unicodeBidi: 'isolate' }}>{m.phones}</span></td>
                            <td style={{ padding: '10px 14px' }}><Badge status={m.status} /></td>
                            <td style={{ padding: '10px 14px', fontSize: 12, color: 'var(--t2)' }}>
                              {sub?.package ? `${sub.package.name} · ${sub.package.duration}` : '—'}
                            </td>
                            <td style={{ padding: '10px 14px', fontSize: 12, color: 'var(--t3)' }}>{fmtDate(sub?.endDate)}</td>
                          </tr>
                        );
                      })}
                    </Table>
                  ) : (
                    <Table headers={[t('ID'), t('Name'), t('Coach Status'), t('PT Sessions'), t('PT Used')]}>
                      {filtered.map(m => (
                        <tr key={m._id}
                          onClick={() => navigate(`/members/${m.systemId}`)}
                          style={{ cursor: 'pointer', borderBottom: '1px solid var(--border)' }}
                          onMouseEnter={e => e.currentTarget.style.background = 'var(--bg)'}
                          onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
                        >
                          <td style={{ padding: '10px 14px', fontSize: 11, color: 'var(--t4)', fontFamily: 'monospace' }}>#{m.systemId}</td>
                          <td style={{ padding: '10px 14px' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                              <Avatar name={m.name} size="sm" />
                              <span style={{ fontSize: 13, fontWeight: 600 }}>{m.name}</span>
                            </div>
                          </td>
                          <td style={{ padding: '10px 14px' }}>
                            <Badge status={m.couch_subscription_status || 'guest'} />
                          </td>
                          <td style={{ padding: '10px 14px', fontSize: 13, fontWeight: 700, color: 'var(--blue)' }}>{m.PT_sessions || 0}</td>
                          <td style={{ padding: '10px 14px', fontSize: 13, color: 'var(--t2)' }}>{m.used_PT_sessions || 0}</td>
                        </tr>
                      ))}
                    </Table>
                  )}
                </div>
                )}
              </>
            )}

            {/* For roles with no member list (Receptionist, Accountant, Managers) show info */}
            {!isSales && !isCoach && (
              <Card>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  {[
                    { label: tr('Name'),          value: user?.name },
                    { label: tr('Email'),         value: user?.email, ltr: true },
                    { label: tr('Mobile'),        value: user?.mobile_number, ltr: true },
                    { label: tr('Role'),          value: user?.role ? t(user.role) : null },
                    { label: tr('Joined'),        value: fmtDate(user?.createdAt) },
                  ].map(row => (
                    <div key={row.label} style={{
                      display: 'grid', gridTemplateColumns: '140px 1fr',
                      padding: '10px 0', borderBottom: '1px solid var(--bg)', gap: 16, alignItems: 'start',
                    }}>
                      <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--t4)' }}>{t(row.label)}</span>
                      <span style={{ fontSize: 13, color: 'var(--t1)' }}>{row.value != null ? <span dir={row.ltr ? 'ltr' : undefined}>{row.value}</span> : '—'}</span>
                    </div>
                  ))}
                </div>
              </Card>
            )}
          </>
        )}
      </div>
      {/* ── Reset Password modal ─────────────────────────────────────── */}
      <Modal
        open={showResetPwd}
        onClose={() => !resettingPwd && setShowResetPwd(false)}
        title={t('Reset Password — {name}', { name: profile?.user?.name ?? '' })}
        size="sm"
        footer={<>
          <Btn variant="ghost" size="sm" onClick={() => setShowResetPwd(false)} disabled={resettingPwd}>{t('Cancel')}</Btn>
          <Btn size="sm" disabled={resettingPwd} onClick={async () => {
            const passwordError = getPasswordStrengthError(newPwd, t);
            if (passwordError) { toast.error(passwordError); return; }
            if (newPwd !== confirmPwd) { toast.error(t('Passwords do not match')); return; }
            setResettingPwd(true);
            try {
              const res = await resetUserPassword(id, newPwd);
              toast.success(res.data.message);
              setShowResetPwd(false);
            } catch (e) { toast.error(e.response?.data?.message ?? t('Failed to reset password')); }
            finally { setResettingPwd(false); }
          }}>
            {resettingPwd ? <Spinner size="sm" /> : <><KeyRound size={14} aria-hidden /> {t('Reset Password')}</>}
          </Btn>
        </>}
      >
        <p style={{ fontSize: 13, color: 'var(--t3)', marginBottom: 16, lineHeight: 1.6 }}>
          {t('Set a temporary password for {name}. They are signed out everywhere, and after signing in with it they must choose their own.', { name: profile?.user?.name ?? '' })}
        </p>
        <PasswordInput
          label={t('New Password')}
          value={newPwd}
          onChange={e => setNewPwd(e.target.value)}
          placeholder={t(PASSWORD_REQUIREMENTS_HINT)}
          autoComplete="new-password"
        />
        <PasswordInput
          label={t('Confirm Password')}
          value={confirmPwd}
          onChange={e => setConfirmPwd(e.target.value)}
          placeholder={t('Repeat new password')}
          autoComplete="new-password"
          fieldStyle={{ marginBottom: 0 }}
        />
      </Modal>
    </Layout>
  );
}

// ── Skeleton ──────────────────────────────────────────────────────────────────
function ProfileSkeleton() {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 8, padding: '16px 18px', display: 'flex', gap: 14 }}>
        <Skeleton h="48px" w="48px" />
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 8, paddingTop: 4 }}>
          <Skeleton h="14px" w="160px" />
          <Skeleton h="11px" w="220px" />
          <Skeleton h="11px" w="180px" />
        </div>
      </div>
      <div style={{ background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 8, height: 200 }} />
    </div>
  );
}
