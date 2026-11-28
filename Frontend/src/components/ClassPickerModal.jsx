import { useEffect, useMemo, useState } from 'react';
import { Modal, Spinner } from './ui';
import { getClasses } from '../api/endpoints';
import { useI18n } from '../i18n/useI18n';

/**
 * Desk picks which catalog class to attend after choosing check-in type "class".
 * `allowedClassIds` (optional) limits choices to what the member's packages open.
 */
export default function ClassPickerModal({
  open,
  busy = false,
  allowedClassIds = null,
  onChoose,
  onClose,
}) {
  const { t } = useI18n();
  const [classes, setClasses] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return undefined;
    let cancelled = false;
    setLoading(true);
    setError('');
    getClasses({ limit: 200 })
      .then((res) => {
        if (!cancelled) setClasses(res.data?.classes || []);
      })
      .catch(() => {
        if (!cancelled) {
          setClasses([]);
          setError(t('Failed to load classes'));
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, [open, t]);

  const visible = useMemo(() => {
    if (!Array.isArray(allowedClassIds) || !allowedClassIds.length) return classes;
    const allow = new Set(allowedClassIds.map(String));
    return classes.filter((cls) => allow.has(String(cls._id)));
  }, [classes, allowedClassIds]);

  return (
    <Modal
      open={open}
      onClose={busy ? undefined : onClose}
      title={t('Select class')}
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
        {t('Which class is this member attending?')}
      </p>
      {loading && (
        <div style={{ display: 'flex', justifyContent: 'center', padding: 20 }}><Spinner size="sm" /></div>
      )}
      {!loading && error && (
        <p style={{ fontSize: 13, color: 'var(--red)', margin: 0 }}>{error}</p>
      )}
      {!loading && !error && visible.length === 0 && (
        <p style={{ fontSize: 13, color: 'var(--t3)', margin: 0 }}>
          {t('No classes available for this member.')}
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
