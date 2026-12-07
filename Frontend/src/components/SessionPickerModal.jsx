import { useEffect, useMemo, useState } from 'react';
import { Modal, Spinner } from './ui';
import { getSessions } from '../api/endpoints';
import { useI18n } from '../i18n/useI18n';

/**
 * Desk picks which catalog session to attend after choosing check-in type "session".
 * `allowedSessionIds` (optional) limits choices to what the member's packages open.
 */
export default function SessionPickerModal({
  open,
  busy = false,
  allowedSessionIds = null,
  onChoose,
  onClose,
}) {
  const { t } = useI18n();
  const [sessions, setSessions] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return undefined;
    let cancelled = false;
    setLoading(true);
    setError('');
    getSessions({ limit: 200 })
      .then((res) => {
        if (!cancelled) setSessions(res.data?.sessions || []);
      })
      .catch(() => {
        if (!cancelled) {
          setSessions([]);
          setError(t('Failed to load sessions'));
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, [open, t]);

  const visible = useMemo(() => {
    if (!Array.isArray(allowedSessionIds) || !allowedSessionIds.length) return sessions;
    const allow = new Set(allowedSessionIds.map(String));
    return sessions.filter((cls) => allow.has(String(cls._id)));
  }, [sessions, allowedSessionIds]);

  return (
    <Modal
      open={open}
      onClose={busy ? undefined : onClose}
      title={t('Select session')}
      maxWidth={480}
      footer={(
        <button
          type="button"
          onClick={onClose}
          disabled={busy}
          style={{
            background: 'none', border: '1px solid var(--border)', borderRadius: 8, padding: '8px 14px',
            fontSize: 13, fontWeight: 600, color: 'var(--t2)', cursor: busy ? 'not-allowed' : 'pointer', fontFamily: 'inherit',
          }}
        >
          {t('Cancel')}
        </button>
      )}
    >
      <p style={{ fontSize: 13, color: 'var(--t2)', margin: '0 0 14px', lineHeight: 1.5 }}>
        {t('Which session is this member attending?')}
      </p>
      {loading && (
        <div style={{ display: 'flex', justifyContent: 'center', padding: 20 }}><Spinner size="sm" /></div>
      )}
      {!loading && error && (
        <p style={{ fontSize: 13, color: 'var(--red)', margin: 0 }}>{error}</p>
      )}
      {!loading && !error && visible.length === 0 && (
        <p style={{ fontSize: 13, color: 'var(--t3)', margin: 0 }}>
          {t('No sessions available for this member.')}
        </p>
      )}
      {!loading && !error && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {visible.map((cls) => (
            <button
              key={cls._id}
              type="button"
              disabled={busy}
              onClick={() => onChoose(cls._id)}
              style={{
                textAlign: 'start',
                padding: '12px 14px',
                borderRadius: 10,
                border: '1px solid var(--border)',
                background: 'var(--card)',
                cursor: busy ? 'not-allowed' : 'pointer',
                fontFamily: 'inherit',
              }}
            >
              <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--t1)' }}>{cls.name}</div>
              {cls.description && (
                <div style={{ fontSize: 12, color: 'var(--t3)', marginTop: 4 }}>
                  {cls.description.length > 90 ? `${cls.description.slice(0, 90)}…` : cls.description}
                </div>
              )}
            </button>
          ))}
        </div>
      )}
      {busy && (
        <div style={{ display: 'flex', justifyContent: 'center', paddingTop: 14 }}><Spinner size="sm" /></div>
      )}
    </Modal>
  );
}
