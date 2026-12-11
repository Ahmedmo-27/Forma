/**
 * Floating tracker for the last App notification: how many phones got it,
 * how many failed, how many are still waiting, and the cooldown before the
 * next send. Lives in Layout so it follows staff around the dashboard;
 * minimizes to a small pill and closes itself once the cooldown is over.
 */
import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { BellRing, ChevronDown, Timer, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useTenant } from '../context/TenantContext';
import { hasAccess } from '../lib/access';
import { getAppNotification } from '../api/endpoints';
import { useI18n } from '../i18n/useI18n';
import { useFormat } from '../i18n/useFormat';
import {
  usePushTracker, useCountdown, formatCountdown, trackSend, updateTracker, clearTracker, toLocalTime,
} from '../lib/pushTracker';

const POLL_MS = 2000;
const GREEN = '#059669';
const RED = '#DC2626';

export function StatusPill({ status }) {
  const { t } = useI18n();
  const [label, bg, color] = {
    sending: [t('Sending…'), '#EFF6FF', '#1D4ED8'],
    sent: [t('Sent'), '#ECFDF5', '#047857'],
    partial: [t('Partly sent'), '#FFFBEB', '#B45309'],
    failed: [t('Not sent'), '#FEF2F2', '#B91C1C'],
    no_devices: [t('No phones'), 'var(--bg)', 'var(--t2)'],
  }[status] || [status, 'var(--bg)', 'var(--t2)'];
  return (
    <span style={{ fontSize: 11, fontWeight: 600, padding: '2px 8px', borderRadius: 999, background: bg, color, border: '1px solid var(--border)', whiteSpace: 'nowrap' }}>
      {label}
    </span>
  );
}

/** Delivered / failed / waiting as one bar. */
function ProgressBar({ delivered, failed, devices }) {
  const total = Math.max(devices, delivered + failed, 1);
  const pct = (n) => `${(n / total) * 100}%`;
  return (
    <div aria-hidden style={{ display: 'flex', height: 8, borderRadius: 999, overflow: 'hidden', background: 'var(--bg, #F1F5F9)', border: '1px solid var(--border)' }}>
      <div style={{ width: pct(delivered), background: GREEN, transition: 'width .4s ease' }} />
      <div style={{ width: pct(failed), background: RED, transition: 'width .4s ease' }} />
    </div>
  );
}

function Stat({ color, label, value }) {
  return (
    <div style={{ minWidth: 0 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 11, color: 'var(--t3)' }}>
        <span aria-hidden style={{ width: 8, height: 8, borderRadius: 2, background: color, flexShrink: 0 }} />
        {label}
      </div>
      <div style={{ fontSize: 16, fontWeight: 700, color: 'var(--t1)' }}>{value}</div>
    </div>
  );
}

const iconBtn = {
  display: 'grid', placeItems: 'center', width: 28, height: 28, borderRadius: 8,
  border: 0, background: 'transparent', color: 'var(--t3)', cursor: 'pointer',
};

export default function PushTracker() {
  const { t } = useI18n();
  const { fmtNumber } = useFormat();
  const { user } = useAuth();
  const { hasFeature } = useTenant() || {};
  const tracker = usePushTracker();
  const allowed = Boolean(user) && hasAccess(user, 'app_push') && Boolean(hasFeature?.('app_notifications'));

  const n = tracker?.notification;
  const sending = n?.status === 'sending';
  const cooldownLeft = useCountdown(tracker?.cooldownUntil);

  // Follow the numbers while phones are still being sent to.
  useEffect(() => {
    if (!allowed || !tracker?.id || !sending) return undefined;
    let alive = true;
    const tick = () => getAppNotification(tracker.id)
      .then((res) => {
        if (!alive) return;
        trackSend({
          notification: res.data.notification,
          cooldownUntil: toLocalTime(res.data.cooldownUntil, res.data.serverNow),
        });
      })
      .catch((err) => { if (alive && err?.response?.status === 404) clearTracker(); });
    const timer = window.setInterval(tick, POLL_MS);
    tick();
    return () => { alive = false; window.clearInterval(timer); };
  }, [allowed, tracker?.id, sending]);

  // Finished and the cooldown is over: nothing left to track.
  useEffect(() => {
    if (tracker && !sending && !cooldownLeft) clearTracker();
  }, [tracker, sending, cooldownLeft]);

  if (!allowed || !n || tracker.closed) return null;
  if (!sending && !cooldownLeft) return null;

  const devices = n.stats?.devices || 0;
  const delivered = n.stats?.delivered || 0;
  const failed = n.stats?.failed || 0;
  const waiting = Math.max(0, devices - delivered - failed);
  const countdown = formatCountdown(cooldownLeft);

  const shell = {
    position: 'fixed',
    insetInlineEnd: 16,
    bottom: 'var(--push-tracker-bottom, 16px)',
    zIndex: 60,
    background: 'var(--surface, #fff)',
    border: '1px solid var(--border)',
    boxShadow: '0 12px 32px rgba(15, 23, 42, 0.18)',
  };

  if (tracker.minimized) {
    return (
      <>
        <TrackerCss />
        <button
          type="button"
          onClick={() => updateTracker({ minimized: false })}
          aria-label={t('Open notification tracker')}
          aria-expanded="false"
          style={{
            ...shell, display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px',
            borderRadius: 999, cursor: 'pointer', fontSize: 12, fontWeight: 600, color: 'var(--t1)',
          }}
        >
          <BellRing size={15} aria-hidden style={{ color: sending ? '#1D4ED8' : GREEN }} />
          <span>{sending ? t('{done}/{total} phones', { done: fmtNumber(delivered + failed), total: fmtNumber(devices) }) : t('{delivered} delivered', { delivered: fmtNumber(delivered) })}</span>
          {failed > 0 && <span style={{ color: RED }}>· {t('{failed} failed', { failed: fmtNumber(failed) })}</span>}
          {cooldownLeft > 0 && (
            <span style={{ display: 'flex', alignItems: 'center', gap: 3, color: 'var(--t3)' }}>
              <Timer size={13} aria-hidden /><span dir="ltr">{countdown}</span>
            </span>
          )}
        </button>
      </>
    );
  }

  return (
    <>
      <TrackerCss />
      <section
        aria-label={t('Notification tracker')}
        aria-live="polite"
        style={{ ...shell, width: 'min(320px, calc(100vw - 32px))', borderRadius: 14, padding: 14 }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
          <BellRing size={16} aria-hidden style={{ color: 'var(--navy)' }} />
          <h2 style={{ fontSize: 13, fontWeight: 700, color: 'var(--t1)', margin: 0, flex: 1 }}>{t('Notification tracker')}</h2>
          <button type="button" style={iconBtn} onClick={() => updateTracker({ minimized: true })} aria-label={t('Minimize')} aria-expanded="true" title={t('Minimize')}>
            <ChevronDown size={16} aria-hidden />
          </button>
          <button type="button" style={iconBtn} onClick={() => updateTracker({ closed: true })} aria-label={t('Close')} title={t('Close')}>
            <X size={16} aria-hidden />
          </button>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
          <div style={{ flex: 1, minWidth: 0, fontSize: 13, fontWeight: 600, color: 'var(--t1)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={n.en?.title}>
            {n.en?.title}
          </div>
          <StatusPill status={n.status} />
        </div>

        <ProgressBar delivered={delivered} failed={failed} devices={devices} />

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8, marginTop: 10 }}>
          <Stat color={GREEN} label={t('Delivered')} value={fmtNumber(delivered)} />
          <Stat color={RED} label={t('Failed')} value={fmtNumber(failed)} />
          <Stat color="var(--border)" label={t('Waiting')} value={fmtNumber(waiting)} />
        </div>
        <div style={{ fontSize: 11, color: 'var(--t4)', marginTop: 6 }}>
          {t('{devices} phones · {people} people', { devices: fmtNumber(devices), people: fmtNumber(n.stats?.members || 0) })}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 12, paddingTop: 10, borderTop: '1px solid var(--border)', fontSize: 12, color: 'var(--t2)' }}>
          <Timer size={14} aria-hidden />
          <span style={{ flex: 1 }}>
            {cooldownLeft > 0
              ? <>{t('Next notification in')} <strong dir="ltr">{countdown}</strong></>
              : t('You can send the next notification')}
          </span>
          <Link to="/app-notifications" style={{ fontSize: 12, fontWeight: 600, color: 'var(--navy)' }}>{t('Open')}</Link>
        </div>
      </section>
    </>
  );
}

// Sit above the phone bottom bar where it is shown (same breakpoint as Layout).
const TRACKER_CSS = '@media (max-width: 1024px) { :root { --push-tracker-bottom: calc(72px + env(safe-area-inset-bottom, 0px)); } }';

function TrackerCss() {
  return <style>{TRACKER_CSS}</style>;
}
