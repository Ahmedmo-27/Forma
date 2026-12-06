import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import QRCode from 'qrcode';
import toast from 'react-hot-toast';
import usePageTitle from '../../hooks/usePageTitle';
import { Alert, Btn, Card, CardHeader, PasswordInput, Spinner, Tabs } from '../../components/ui';
import LanguageSwitch from '../../components/LanguageSwitch';
import { useI18n } from '../../i18n/useI18n';
import { useFormat } from '../../i18n/useFormat';
import {
  changeMemberPassword,
  getMemberAttendance,
  getMemberMe,
  isMemberAuthError,
  memberApiError,
  memberLogout,
} from '../../api/memberPortal';

const DAY_MS = 24 * 60 * 60 * 1000;

function useStatusLabels() {
  const { t } = useI18n();
  return {
    active: t('Active'),
    upcoming: t('Starts soon'),
    expired: t('Expired'),
    used_up: t('All sessions used'),
    pending: t('Waiting for approval'),
    denied: t('Not approved'),
    refunded: t('Refunded'),
    cancelled: t('Cancelled'),
    completed: t('Completed'),
    transferred: t('Transferred'),
    closed: t('Closed'),
    frozen: t('Frozen'),
    guest: t('Guest'),
  };
}

const STATUS_COLORS = {
  active: { bg: '#ECFDF5', color: '#047857', border: '#A7F3D0' },
  upcoming: { bg: '#EFF6FF', color: '#1D4ED8', border: '#BFDBFE' },
  pending: { bg: '#FFFBEB', color: '#B45309', border: '#FDE68A' },
  frozen: { bg: '#EFF6FF', color: '#1D4ED8', border: '#BFDBFE' },
};
const MUTED = { bg: '#F3F4F6', color: '#4B5563', border: '#E5E7EB' };

function StatusPill({ status }) {
  const labels = useStatusLabels();
  const c = STATUS_COLORS[status] || MUTED;
  return (
    <span style={{
      display: 'inline-block', padding: '3px 10px', borderRadius: 999, fontSize: 12, fontWeight: 600,
      background: c.bg, color: c.color, border: `1px solid ${c.border}`,
    }}>
      {labels[status] || status}
    </span>
  );
}

function Stat({ label, value }) {
  return (
    <div style={{ minWidth: 110 }}>
      <div style={{ fontSize: 12, color: 'var(--t4)' }}>{label}</div>
      <div style={{ fontSize: 16, fontWeight: 700, color: 'var(--t1)', marginTop: 2 }}>{value}</div>
    </div>
  );
}

function CheckInCard({ member }) {
  const { t } = useI18n();
  const [qr, setQr] = useState('');
  const code = member?.checkInCode;

  useEffect(() => {
    let alive = true;
    if (!code) return undefined;
    QRCode.toDataURL(code, { margin: 1, width: 320 })
      .then((url) => { if (alive) setQr(url); })
      .catch(() => { if (alive) setQr(''); });
    return () => { alive = false; };
  }, [code]);

  if (!code) return null;
  return (
    <Card style={{ textAlign: 'center' }}>
      <CardHeader title={t('Check-in code')} sub={t('Show this at reception to check in.')} />
      {qr
        ? <img src={qr} alt={t('Check-in QR code')} style={{ width: 220, height: 220, maxWidth: '100%', display: 'block', margin: '0 auto' }} />
        : <div style={{ height: 220, display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Spinner /></div>}
      <div style={{ fontSize: 24, fontWeight: 800, letterSpacing: 2, color: 'var(--t1)', marginTop: 8 }}>{code}</div>
      <div style={{ fontSize: 12, color: 'var(--t4)' }}>{t('Member ID')}</div>
    </Card>
  );
}

function SubscriptionCard({ sub }) {
  const { t } = useI18n();
  const { fmtDate, fmtNumber } = useFormat();
  if (!sub) {
    return (
      <Card>
        <CardHeader title={t('Membership')} />
        <p style={{ fontSize: 14, color: 'var(--t3)', margin: 0 }}>
          {t('You have no active package right now. Visit reception to renew.')}
        </p>
      </Card>
    );
  }
  const daysLeft = sub.endDate
    ? Math.max(0, Math.ceil((new Date(sub.endDate).getTime() - Date.now()) / DAY_MS))
    : null;
  return (
    <Card>
      <CardHeader title={sub.packageName} sub={t('Current package')}>
        <StatusPill status={sub.status} />
      </CardHeader>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 20 }}>
        <Stat label={t('Starts')} value={sub.startDate ? fmtDate(sub.startDate) : '—'} />
        <Stat label={t('Ends')} value={sub.endDate ? fmtDate(sub.endDate) : '—'} />
        {daysLeft != null && <Stat label={t('Days left')} value={fmtNumber(daysLeft)} />}
        {sub.sessionLimit != null && (
          <Stat
            label={t('Sessions left')}
            value={t('{left} of {total}', { left: fmtNumber(sub.sessionsLeft), total: fmtNumber(sub.sessionLimit) })}
          />
        )}
        {sub.classCredits > 0 && (
          <Stat
            label={t('Class credits left')}
            value={fmtNumber(Math.max(0, sub.classCredits - sub.classCreditsUsed))}
          />
        )}
      </div>
    </Card>
  );
}

function OverviewTab({ data }) {
  const { t } = useI18n();
  const { fmtDate, fmtNumber } = useFormat();
  const { member, currentSubscription, subscriptions } = data;
  const history = subscriptions.filter((s) => s.id !== currentSubscription?.id);

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      {member.blocked && (
        <Alert type="error">
          {member.suspendedUntil
            ? t('Your membership is suspended until {date}. Please contact reception.', { date: fmtDate(member.suspendedUntil) })
            : t('Your membership is on hold. Please contact reception.')}
        </Alert>
      )}
      {member.freeze && (
        <Alert type="info">
          {member.freeze.endDate
            ? t('Your membership is frozen until {date}.', { date: fmtDate(member.freeze.endDate) })
            : t('Your membership is frozen.')}
        </Alert>
      )}

      <div style={{ display: 'grid', gap: 16, gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))' }}>
        <CheckInCard member={member} />
        <div style={{ display: 'grid', gap: 16, alignContent: 'start' }}>
          <SubscriptionCard sub={currentSubscription} />
          {member.pt && (
            <Card>
              <CardHeader title={t('Personal training')} sub={member.coach ? t('Coach: {name}', { name: member.coach }) : undefined} />
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 20 }}>
                <Stat label={t('Sessions left')} value={t('{left} of {total}', { left: fmtNumber(member.pt.left), total: fmtNumber(member.pt.total) })} />
                {member.pt.expiresAt && <Stat label={t('Ends')} value={fmtDate(member.pt.expiresAt)} />}
              </div>
            </Card>
          )}
        </div>
      </div>

      {history.length > 0 && (
        <Card>
          <CardHeader title={t('Package history')} />
          <div style={{ display: 'grid', gap: 10 }}>
            {history.map((s) => (
              <div key={s.id} style={{
                display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12,
                paddingBottom: 10, borderBottom: '1px solid var(--border)',
              }}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 600, fontSize: 14, color: 'var(--t1)' }}>{s.packageName}</div>
                  <div style={{ fontSize: 12, color: 'var(--t4)' }}>
                    {s.startDate ? fmtDate(s.startDate) : '—'} → {s.endDate ? fmtDate(s.endDate) : '—'}
                  </div>
                </div>
                <StatusPill status={s.status} />
              </div>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
}

function AttendanceTab({ onAuthError }) {
  const { t } = useI18n();
  const { fmtDateTime } = useFormat();
  const [items, setItems] = useState([]);
  const [page, setPage] = useState(0);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [loaded, setLoaded] = useState(false);

  const load = useCallback(async (nextPage) => {
    setLoading(true);
    setError('');
    try {
      const data = await getMemberAttendance({ page: nextPage, limit: 20 });
      setItems((prev) => (nextPage === 1 ? data.items : [...prev, ...data.items]));
      setTotal(data.total);
      setPage(nextPage);
      setLoaded(true);
    } catch (err) {
      if (isMemberAuthError(err)) onAuthError();
      else setError(memberApiError(err, t('Could not load your visits')));
    } finally {
      setLoading(false);
    }
  }, [onAuthError, t]);

  useEffect(() => { load(1); }, [load]);

  const kindLabel = { gym: t('Gym visit'), class: t('Class'), pt: t('PT session') };

  return (
    <Card>
      <CardHeader title={t('Visits')} sub={loaded ? t('{count} check-ins in total', { count: total }) : undefined} />
      {error && (
        <>
          <Alert type="error">{error}</Alert>
          <Btn variant="outline" onClick={() => load(items.length ? page + 1 : 1)}>{t('Try again')}</Btn>
        </>
      )}
      {!loading && !error && items.length === 0 && (
        <p style={{ fontSize: 14, color: 'var(--t3)', margin: 0 }}>{t('No visits yet.')}</p>
      )}
      <div style={{ display: 'grid', gap: 8 }}>
        {items.map((v) => (
          <div key={v.id} style={{
            display: 'flex', justifyContent: 'space-between', gap: 12,
            paddingBottom: 8, borderBottom: '1px solid var(--border)',
          }}>
            <div>
              <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--t1)' }}>
                {v.className || kindLabel[v.kind] || kindLabel.gym}
              </div>
              {v.branch && <div style={{ fontSize: 12, color: 'var(--t4)' }}>{v.branch}</div>}
            </div>
            <div style={{ fontSize: 13, color: 'var(--t3)', whiteSpace: 'nowrap' }}>
              {v.at ? fmtDateTime(v.at) : '—'}
            </div>
          </div>
        ))}
      </div>
      {loading && <div style={{ display: 'flex', justifyContent: 'center', padding: 12 }}><Spinner /></div>}
      {!loading && items.length < total && (
        <div style={{ marginTop: 12 }}>
          <Btn variant="outline" fullWidth onClick={() => load(page + 1)}>{t('Show more')}</Btn>
        </div>
      )}
    </Card>
  );
}

function AccountTab({ data, onAuthError, onPasswordChanged }) {
  const { t } = useI18n();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    const errs = {};
    if (!current) errs.current = t('Current password is required');
    if (next.length < 8) errs.next = t('Password must be at least 8 characters');
    else if (!/[A-Za-z]/.test(next) || !/[0-9]/.test(next)) errs.next = t('Password must include at least one letter and one number');
    if (next !== confirm) errs.confirm = t('Passwords do not match');
    setErrors(errs);
    if (Object.keys(errs).length) return;

    setSaving(true);
    try {
      await changeMemberPassword(current, next);
      setCurrent(''); setNext(''); setConfirm('');
      toast.success(t('Password changed'));
      onPasswordChanged();
    } catch (err) {
      if (isMemberAuthError(err)) onAuthError();
      else setErrors({ form: memberApiError(err, t('Could not change your password')) });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div style={{ display: 'grid', gap: 16, maxWidth: 480 }}>
      <Card>
        <CardHeader title={t('Your login')} />
        <div style={{ fontSize: 13, color: 'var(--t4)' }}>{t('Username')}</div>
        <div style={{ fontSize: 16, fontWeight: 700, color: 'var(--t1)', direction: 'ltr', textAlign: 'start' }}>
          {data.member.username}
        </div>
      </Card>
      <Card>
        <CardHeader title={t('Change password')} />
        {data.mustChangePassword && (
          <Alert type="info">{t('You are still using the password the gym sent you. Please choose your own.')}</Alert>
        )}
        <form onSubmit={submit} noValidate>
          {errors.form && <Alert type="error">{errors.form}</Alert>}
          <PasswordInput label={t('Current password')} value={current} autoComplete="current-password" error={errors.current} onChange={(e) => setCurrent(e.target.value)} />
          <PasswordInput label={t('New password')} value={next} autoComplete="new-password" error={errors.next} hint={t('At least 8 characters with a letter and a number')} onChange={(e) => setNext(e.target.value)} />
          <PasswordInput label={t('Confirm new password')} value={confirm} autoComplete="new-password" error={errors.confirm} onChange={(e) => setConfirm(e.target.value)} />
          <Btn type="submit" disabled={saving}>{saving ? t('Saving…') : t('Change password')}</Btn>
        </form>
      </Card>
    </div>
  );
}

export default function MemberPortal() {
  const { t } = useI18n();
  usePageTitle(t('My membership'));
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const tab = ['overview', 'visits', 'account'].includes(params.get('tab')) ? params.get('tab') : 'overview';
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  const toLogin = useCallback(() => navigate('/member/login', { replace: true }), [navigate]);

  const load = useCallback(async () => {
    try {
      setData(await getMemberMe());
      setError('');
    } catch (err) {
      if (isMemberAuthError(err)) toLogin();
      else setError(memberApiError(err, t('Could not load your membership')));
    }
  }, [toLogin, t]);

  useEffect(() => { load(); }, [load]);

  const signOut = async () => {
    await memberLogout().catch(() => {});
    toLogin();
  };

  const setTab = (next) => setParams(next === 'overview' ? {} : { tab: next }, { replace: true });

  if (!data) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
        {error
          ? <div style={{ maxWidth: 400 }}><Alert type="error">{error}</Alert><Btn onClick={load}>{t('Try again')}</Btn></div>
          : <Spinner />}
      </div>
    );
  }

  const tabs = [
    { id: 'overview', label: t('Overview') },
    { id: 'visits', label: t('Visits') },
    { id: 'account', label: t('Account') },
  ];

  return (
    <div style={{ minHeight: '100vh', background: 'var(--bg)' }}>
      <header style={{
        background: 'var(--nav-bg, #142843)', color: '#FFFFFF',
        padding: '14px clamp(16px, 4vw, 32px)',
        display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12,
      }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 12, opacity: 0.75 }}>{data.gym.name}</div>
          <div style={{ fontSize: 18, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {data.member.name}
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <LanguageSwitch tone="dark" showLabel={false} />
          <button
            type="button"
            onClick={signOut}
            style={{
              background: 'transparent', color: '#FFFFFF', cursor: 'pointer',
              border: '1px solid rgba(255,255,255,0.35)', borderRadius: 7,
              padding: '6px 14px', fontSize: 12, fontWeight: 600, fontFamily: 'inherit',
            }}
          >
            {t('Sign out')}
          </button>
        </div>
      </header>

      <main style={{ maxWidth: 960, margin: '0 auto', padding: '16px clamp(12px, 4vw, 32px) 40px' }}>
        {data.mustChangePassword && tab !== 'account' && (
          <Alert type="warning">
            <span style={{ flex: 1 }}>{t('Please change the password the gym sent you.')}</span>
            <Btn size="sm" variant="outline" onClick={() => setTab('account')}>{t('Change password')}</Btn>
          </Alert>
        )}
        <Tabs tabs={tabs} active={tab} onChange={setTab} />
        {tab === 'overview' && <OverviewTab data={data} />}
        {tab === 'visits' && <AttendanceTab onAuthError={toLogin} />}
        {tab === 'account' && <AccountTab data={data} onAuthError={toLogin} onPasswordChanged={load} />}
      </main>
    </div>
  );
}
