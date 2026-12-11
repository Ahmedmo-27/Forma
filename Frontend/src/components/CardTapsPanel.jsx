import { useCallback, useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { AlertTriangle, Clock, CreditCard, X } from 'lucide-react';
import { Btn, Spinner } from './ui';
import { cancelCardEntry, listCardEntries, resolveCardEntry } from '../api/endpoints';
import { subscribeLiveEvents } from '../api/live';
import { useI18n } from '../i18n/useI18n';
import { useFormat } from '../i18n/useFormat';

const STATUS_STYLE = {
  AWAITING_CHOICE: { bg: '#EFF6FF', border: '#BFDBFE', fg: '#1D4ED8' },
  UNANSWERED: { bg: '#FFFBEB', border: '#FDE68A', fg: '#B45309' },
  FAILED: { bg: '#FEF2F2', border: '#FECACA', fg: '#B91C1C' },
};

/**
 * Front desk view of card taps at an access-card branch: taps waiting for the
 * member's choice, choices that timed out, and failed taps. Staff pick the
 * option for the member or dismiss the tap. A reader that types like a
 * keyboard can also be used in the "Card number" box.
 */
export default function CardTapsPanel({ locationId, branchName, onTap }) {
  const { t } = useI18n();
  const { fmtTime } = useFormat();
  const [entries, setEntries] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(null);
  const [code, setCode] = useState('');
  const [tapping, setTapping] = useState(false);
  const mounted = useRef(true);

  const statusLabel = (status) => ({
    AWAITING_CHOICE: t('Waiting for member'),
    UNANSWERED: t('No answer'),
    FAILED: t('Failed'),
  }[status] || status);

  const load = useCallback(async () => {
    if (!locationId) return;
    try {
      const res = await listCardEntries(locationId, { open: 1 });
      if (mounted.current) setEntries(res.data?.entries || []);
    } catch {
      /* the list stays as it was */
    } finally {
      if (mounted.current) setLoading(false);
    }
  }, [locationId]);

  useEffect(() => {
    mounted.current = true;
    setLoading(true);
    load();
    const stop = subscribeLiveEvents((event) => {
      if (event?.type === 'card-tap' && (!event.locationId || String(event.locationId) === String(locationId))) load();
    });
    // Waiting choices turn into "No answer" on the server after a few minutes.
    const poll = setInterval(() => { if (!document.hidden) load(); }, 30000);
    return () => { mounted.current = false; stop(); clearInterval(poll); };
  }, [load, locationId]);

  const resolve = async (entry, option) => {
    setBusy(`${entry._id}:${option.key}`);
    try {
      await resolveCardEntry(entry._id, option.key);
      toast.success(t('{name} checked in · {option}', { name: entry.member?.name || '', option: option.title }));
    } catch (err) {
      toast.error(err.response?.data?.message || t('Check-in failed'));
    } finally {
      setBusy(null);
      load();
    }
  };

  const dismiss = async (entry) => {
    setBusy(`${entry._id}:dismiss`);
    try {
      await cancelCardEntry(entry._id);
    } catch (err) {
      toast.error(err.response?.data?.message || t('Could not dismiss this tap'));
    } finally {
      setBusy(null);
      load();
    }
  };

  const submitCode = async (e) => {
    e.preventDefault();
    const value = code.trim();
    if (!value || tapping) return;
    setTapping(true);
    try {
      await onTap?.(value);
      setCode('');
    } finally {
      setTapping(false);
      load();
    }
  };

  return (
    <div style={{
      display: 'flex', flexDirection: 'column', gap: 10, padding: 14, borderRadius: 14,
      border: '1px solid var(--border)', background: 'var(--card)', boxShadow: '0 1px 3px rgba(0,0,0,0.04)',
    }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <CreditCard size={16} color="var(--navy)" aria-hidden />
        <strong style={{ fontSize: 14, color: 'var(--t1)' }}>{t('Card taps')}</strong>
        {branchName && <span style={{ fontSize: 12, color: 'var(--t4)' }}>· <bdi>{branchName}</bdi></span>}
      </div>

      <form onSubmit={submitCode} style={{ display: 'flex', gap: 8 }}>
        <input
          value={code}
          onChange={(e) => setCode(e.target.value)}
          placeholder={t('Card number')}
          aria-label={t('Card number')}
          dir="ltr"
          style={{
            flex: 1, minWidth: 0, padding: '8px 10px', borderRadius: 8, fontSize: 13,
            border: '1px solid var(--border)', background: 'var(--bg, #fff)', color: 'var(--t1)', fontFamily: 'inherit',
          }}
        />
        <Btn size="sm" type="submit" disabled={!code.trim() || tapping}>{t('Tap')}</Btn>
      </form>

      {loading ? (
        <div style={{ display: 'flex', justifyContent: 'center', padding: 8 }}><Spinner size="sm" /></div>
      ) : entries.length === 0 ? (
        <p style={{ margin: 0, fontSize: 12, color: 'var(--t4)' }}>{t('No card taps waiting.')}</p>
      ) : (
        <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
          {entries.map((entry) => {
            const style = STATUS_STYLE[entry.status] || STATUS_STYLE.FAILED;
            const open = entry.status === 'AWAITING_CHOICE' || entry.status === 'UNANSWERED';
            return (
              <li key={entry._id} style={{ padding: 10, borderRadius: 10, background: style.bg, border: `1px solid ${style.border}` }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  {entry.status === 'FAILED'
                    ? <AlertTriangle size={14} color={style.fg} aria-hidden />
                    : <Clock size={14} color={style.fg} aria-hidden />}
                  <strong style={{ fontSize: 13, color: 'var(--t1)', flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {entry.member?.name || <span dir="ltr">{entry.code || t('Unknown card')}</span>}
                  </strong>
                  <span style={{ fontSize: 11, fontWeight: 700, color: style.fg }}>{statusLabel(entry.status)}</span>
                  <span style={{ fontSize: 11, color: 'var(--t4)' }}>{fmtTime(entry.tappedAt, { hour: 'numeric', minute: '2-digit' })}</span>
                  <button
                    type="button"
                    onClick={() => dismiss(entry)}
                    disabled={Boolean(busy)}
                    aria-label={t('Dismiss')}
                    title={t('Dismiss')}
                    style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--t3)', padding: 2, display: 'flex' }}
                  >
                    <X size={14} />
                  </button>
                </div>
                {entry.status === 'FAILED' && entry.message && (
                  <div style={{ fontSize: 12, color: style.fg, marginTop: 4 }}>{entry.message}</div>
                )}
                {open && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
                    {entry.options.map((option) => (
                      <Btn
                        key={option.key}
                        size="sm"
                        variant="outline"
                        disabled={Boolean(busy)}
                        onClick={() => resolve(entry, option)}
                      >
                        {busy === `${entry._id}:${option.key}` ? <Spinner size="sm" /> : option.title}
                      </Btn>
                    ))}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
