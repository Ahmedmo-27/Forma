import { useEffect, useState } from 'react';
import { Modal, Btn } from './ui';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../i18n/useI18n';
import { tr } from '../i18n/translate';

const TYPE_LABEL = {
  feature: tr('New feature'),
  warning: tr('Warning'),
  maintenance: tr('Maintenance'),
  info: tr('Update'),
};

const TYPE_COLOR = {
  feature: 'var(--green, #16a34a)',
  warning: 'var(--amber, #d97706)',
  maintenance: 'var(--amber, #d97706)',
  info: 'var(--navy, #1e3a5f)',
};

/**
 * Auto-opens once per browser session for each unread announcement.
 * Remembered in sessionStorage because every page mounts its own Layout, and so its own copy of this modal.
 */
export default function WhatsNewModal({ unread = [], onDismissAll, dismissing = false }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const { user } = useAuth();
  const storageKey = `forma:whats-new-shown:${user?.id || user?._id || ''}`;
  const unreadIds = unread.map((item) => item._id).join(',');

  useEffect(() => {
    if (!unreadIds) return;
    try {
      const shown = (sessionStorage.getItem(storageKey) || '').split(',');
      if (unreadIds.split(',').every((id) => shown.includes(id))) return;
      sessionStorage.setItem(storageKey, unreadIds);
    } catch { /* private mode */ }
    setOpen(true);
  }, [unreadIds, storageKey]);

  if (!unread.length && !open) return null;

  const handleGotIt = async () => {
    try {
      await onDismissAll?.();
    } finally {
      setOpen(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={() => setOpen(false)}
      title={t("What's new")}
      size="md"
      footer={
        <>
          <Btn variant="ghost" onClick={() => setOpen(false)}>
            {t('Later')}
          </Btn>
          <Btn variant="primary" onClick={handleGotIt} disabled={dismissing}>
            {t('Got it')}
          </Btn>
        </>
      }
    >
      <p style={{ margin: '0 0 14px', fontSize: 13, color: 'var(--t2)', lineHeight: 1.45 }}>
        {t('Here are recent platform updates for your role and plan.')}
      </p>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {unread.map((item) => (
          <div
            key={item._id}
            style={{
              padding: '12px 14px',
              borderRadius: 10,
              border: '1px solid var(--border)',
              background: 'var(--bg)',
            }}
          >
            <div
              style={{
                fontSize: 10,
                fontWeight: 700,
                letterSpacing: '0.04em',
                textTransform: 'uppercase',
                color: TYPE_COLOR[item.type] || TYPE_COLOR.info,
                marginBottom: 4,
              }}
            >
              {t(TYPE_LABEL[item.type] || 'Update')}
            </div>
            <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--t1)', marginBottom: 4 }}>
              {item.title}
            </div>
            <div style={{ fontSize: 13, color: 'var(--t2)', lineHeight: 1.5, whiteSpace: 'pre-wrap' }}>
              {item.message}
            </div>
          </div>
        ))}
      </div>
    </Modal>
  );
}
