import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import QRCode from 'qrcode';
import toast from 'react-hot-toast';
import usePageTitle from '../../hooks/usePageTitle';
import { Alert, Btn, Card, CardHeader, PasswordInput, Spinner, Tabs } from '../../components/ui';
import LanguageSwitch from '../../components/LanguageSwitch';
import { useI18n } from '../../i18n/useI18n';
import { useFormat } from '../../i18n/useFormat';
import { apiOrigin } from '../../api/axios';
import { brandingCssVars } from '../../lib/brandingTheme';
import { memberPortalTabIds, viewerOf } from '../../lib/memberPortalTabs';
import { ScheduleTab, ShopTab } from './CatalogTabs';
import ClassQrScanModal from '../../components/ClassQrScanModal';
import { CLASS_QR_PARAM, classQrToken, stashPendingClassCheckIn, takePendingClassCheckIn } from '../../lib/classQr';
import {
  changeMemberPassword,
  getMemberAttendance,
  getMemberMe,
  isMemberAuthError,
  memberApiError,
  memberClassCheckIn,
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
      <div style={{ fontSize: 16, fontWeight: 700, color: 'var(--navy)', marginTop: 2 }}>{value}</div>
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
      <h3 style={{ fontSize: 14, fontWeight: 700, color: 'var(--t1)', margin: 0 }}>{t('Check-in code')}</h3>
      <p style={{ fontSize: 12, color: 'var(--t4)', margin: '4px 0 14px' }}>{t('Show this at reception to check in.')}</p>
      {qr
        ? <img src={qr} alt={t('Check-in QR code')} style={{ width: 220, height: 220, maxWidth: '100%', display: 'block', margin: '0 auto' }} />
        : <div style={{ height: 220, display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Spinner /></div>}
      <div style={{ fontSize: 24, fontWeight: 800, letterSpacing: 2, color: 'var(--navy)', marginTop: 8 }}>{code}</div>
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
        <CardHeader title={t('Gym membership')} />
        <p style={{ fontSize: 14, color: 'var(--t3)', margin: 0 }}>
          {t('No active gym membership right now. Visit reception to renew.')}
        </p>
      </Card>
    );
  }
  const daysLeft = sub.endDate
    ? Math.max(0, Math.ceil((new Date(sub.endDate).getTime() - Date.now()) / DAY_MS))
    : null;
  return (
    <Card>
      <CardHeader title={sub.packageName} sub={t('Gym membership')}>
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
        {sub.sessionCredits > 0 && (
          <Stat
            label={t('Session credits left')}
            value={fmtNumber(Math.max(0, sub.sessionCredits - sub.sessionCreditsUsed))}
          />
        )}
        {(sub.sessionSplit || []).map((line) => (
          <Stat
            key={line.name}
            label={line.name}
            value={t('{left} of {total}', { left: fmtNumber(line.left), total: fmtNumber(line.credits) })}
          />
        ))}
      </div>
    </Card>
  );
}

/** What a guest sees first: they are in the gym's system but not subscribed yet. */
function GuestWelcome({ data }) {
  const { t } = useI18n();
  const phone = data?.appConfig?.catalog?.contactWhatsapp;
  const waUrl = phone ? `https://wa.me/${String(phone).replace(/[^\d]/g, '')}` : null;
  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <Card>
        <CardHeader title={t('Welcome to {gym}', { gym: data.gym.name })} sub={t('Guest account')} />
        <p style={{ fontSize: 14, color: 'var(--t3)', margin: 0, lineHeight: 1.6 }}>
          {t('You are registered with the gym as a guest. Visit reception to choose a package and become a member.')}
        </p>
        {waUrl && (
          <div style={{ marginTop: 14 }}>
            <Btn variant="success" onClick={() => window.open(waUrl, '_blank', 'noopener')}>
              {t('Message the gym on WhatsApp')}
            </Btn>
          </div>
        )}
      </Card>
    </div>
  );
}

function OverviewTab({ data, onScanClass }) {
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
          <Card>
            <CardHeader title={t('Class check-in')} sub={t('In class? Scan the QR code shown by your coach or reception.')} />
            <Btn onClick={onScanClass}>{t('Scan class QR')}</Btn>
          </Card>
          <SubscriptionCard sub={currentSubscription} />
          {member.pt && (
            <Card>
              <CardHeader
                title={t('Personal training')}
                sub={member.coach ? t('Separate PT package · Coach: {name}', { name: member.coach }) : t('Separate PT package')}
              />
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

  const kindLabel = { gym: t('Gym visit'), session: t('Session'), pt: t('PT session') };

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
                {v.sessionName || kindLabel[v.kind] || kindLabel.gym}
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

function AccountRow({ label, value, ltr = false }) {
  return (
    <div>
      <div style={{ fontSize: 12, color: 'var(--t4)' }}>{label}</div>
      <div style={{
        fontSize: 16, fontWeight: 700, color: 'var(--t1)', marginTop: 2,
        ...(ltr ? { direction: 'ltr', textAlign: 'start', unicodeBidi: 'plaintext' } : {}),
      }}>
        {value}
      </div>
    </div>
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
    <div style={{
      display: 'grid', gap: 16, alignItems: 'stretch',
      gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))',
    }}>
      <Card style={{ display: 'flex', flexDirection: 'column' }}>
        <CardHeader title={t('Your login')} />
        <div style={{ display: 'grid', gap: 14 }}>
          <AccountRow label={t('Name')} value={data.member.name} />
          {data.member.memberId != null && <AccountRow label={t('Member ID')} value={data.member.memberId} ltr />}
          <AccountRow label={t('Username')} value={data.member.username} ltr />
        </div>
        <div style={{
          marginTop: 'auto', paddingTop: 20,
          fontSize: 12, color: 'var(--t4)', lineHeight: 1.5,
        }}>
          <div style={{ borderTop: '1px solid var(--border)', paddingTop: 14 }}>
            {t('Forgot your password? Ask the gym reception to send a new one.')}
          </div>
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

function gymInitials(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  return (parts.slice(0, 2).map((p) => p[0]).join('') || 'G').toUpperCase();
}

/** The gym's own logo on a white tile; initials when it has none or it fails to load. */
function GymLogo({ gym, size = 48 }) {
  const [failed, setFailed] = useState(false);
  const src = gym?.logoUrl && !failed ? `${apiOrigin}${gym.logoUrl}` : null;
  return (
    <div style={{
      width: size, height: size, flexShrink: 0, borderRadius: 12,
      background: '#FFFFFF', boxShadow: '0 2px 10px rgba(0,0,0,0.18)',
      display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden',
    }}>
      {src ? (
        <img
          src={src}
          alt={gym?.name || ''}
          onError={() => setFailed(true)}
          style={{ width: '100%', height: '100%', objectFit: 'contain', padding: 4, boxSizing: 'border-box' }}
        />
      ) : (
        <span style={{ fontWeight: 800, fontSize: size * 0.36, color: 'var(--navy)' }}>
          {gymInitials(gym?.name)}
        </span>
      )}
    </div>
  );
}

export default function MemberPortal() {
  const { t } = useI18n();
  usePageTitle(t('My membership'));
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [data, setData] = useState(null);
  const tabIds = useMemo(() => memberPortalTabIds(data), [data]);
  const tab = tabIds.includes(params.get('tab')) ? params.get('tab') : 'overview';
  const guest = viewerOf(data) === 'guest';
  const [error, setError] = useState('');
  const [scanOpen, setScanOpen] = useState(false);

  // A class QR opened with the phone camera lands here as ?classCheckIn=<code>.
  // Keep it until the member is signed in and loaded.
  useEffect(() => {
    const code = params.get(CLASS_QR_PARAM);
    if (!code) return;
    stashPendingClassCheckIn(code);
    const next = new URLSearchParams(params);
    next.delete(CLASS_QR_PARAM);
    setParams(next, { replace: true });
  }, [params, setParams]);

  const checkIntoClass = useCallback(async (token) => {
    if (!token) {
      toast.error(t('This isn’t a class check-in QR'));
      return;
    }
    try {
      const res = await memberClassCheckIn(token);
      toast.success(res.sessionCreditsLeft != null
        ? t('You’re checked in · {count} session credits left', { count: res.sessionCreditsLeft })
        : t('You’re checked in'));
    } catch (err) {
      toast.error(memberApiError(err, t('Could not check you in')), { duration: 6000 });
    }
  }, [t]);

  useEffect(() => {
    if (!data || guest) return;
    const pending = takePendingClassCheckIn();
    if (pending) checkIntoClass(pending);
  }, [data, guest, checkIntoClass]);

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

  // The gym's palette, scoped to this page so the staff theme provider cannot reset it.
  const themeVars = useMemo(() => brandingCssVars(data?.gym?.palette) || {}, [data?.gym?.palette]);

  if (!data) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
        {error
          ? <div style={{ maxWidth: 400 }}><Alert type="error">{error}</Alert><Btn onClick={load}>{t('Try again')}</Btn></div>
          : <Spinner />}
      </div>
    );
  }

  const firstName = String(data.member.name || '').trim().split(' ')[0] || data.member.name;

  const tabLabels = {
    overview: guest ? t('Welcome') : t('Overview'),
    shop: t('Shop'),
    schedule: t('Schedule'),
    visits: t('Visits'),
    account: t('Account'),
  };
  const tabs = tabIds.map((id) => ({ id, label: tabLabels[id] || id }));

  return (
    <div style={{ minHeight: '100vh', background: 'var(--bg)', color: 'var(--t1)', ...themeVars }}>
      <header style={{
        background: 'linear-gradient(135deg, var(--nav-bg, #142843), color-mix(in srgb, var(--nav-bg, #142843) 70%, var(--navy-2, #1E3A5F)))',
        color: '#FFFFFF',
        padding: '18px clamp(16px, 4vw, 32px)',
        boxShadow: '0 2px 12px rgba(0,0,0,0.12)',
      }}>
        <div style={{
          maxWidth: 960, margin: '0 auto',
          display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap',
        }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 14, minWidth: 0 }}>
          <GymLogo gym={data.gym} size={52} />
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 20, fontWeight: 800, letterSpacing: '-0.2px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {data.gym.name}
            </div>
            <div style={{ fontSize: 13, opacity: 0.8, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {t('Welcome back, {name}!', { name: firstName })}
            </div>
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
        {tab === 'overview' && (guest ? <GuestWelcome data={data} /> : <OverviewTab data={data} onScanClass={() => setScanOpen(true)} />)}
        {tab === 'shop' && <ShopTab appConfig={data.appConfig} onAuthError={toLogin} />}
        {tab === 'schedule' && <ScheduleTab appConfig={data.appConfig} onAuthError={toLogin} />}
        {tab === 'visits' && <AttendanceTab onAuthError={toLogin} />}
        {tab === 'account' && <AccountTab data={data} onAuthError={toLogin} onPasswordChanged={load} />}
      </main>
      <ClassQrScanModal
        open={scanOpen}
        onClose={() => setScanOpen(false)}
        onScan={(raw) => { setScanOpen(false); checkIntoClass(classQrToken(raw)); }}
      />
    </div>
  );
}
