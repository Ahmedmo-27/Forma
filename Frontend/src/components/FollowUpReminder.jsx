import { Btn } from './ui';
import { useI18n } from '../i18n/useI18n';
import { localizeNotification } from '../lib/notificationLocalize';

/** Pop-up that stays until the rep opens it or dismisses it. */
export default function FollowUpReminder({ notification, visible, onOpen, onDismiss }) {
  const { t } = useI18n();
  const { title, message } = localizeNotification(notification, t);
  return (
    <div role="alert" className="follow-up-reminder" style={{
      width: 320, maxWidth: 'calc(100vw - 32px)', padding: '14px 16px', borderRadius: 10, background: 'var(--card)',
      border: '1px solid var(--border)', borderInlineStart: '4px solid var(--amber)', boxShadow: '0 8px 28px rgba(0,0,0,0.18)',
      opacity: visible ? 1 : 0, transition: 'opacity 0.15s',
    }}>
      <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--t1)' }}>{title}</div>
      <div style={{ fontSize: 13, color: 'var(--t2)', margin: '4px 0 12px' }}>{message}</div>
      <div style={{ display: 'flex', gap: 8 }}>
        <Btn size="xs" onClick={onOpen}>{t('See follow-ups')}</Btn>
        <Btn size="xs" variant="outline" onClick={onDismiss}>{t('Dismiss')}</Btn>
      </div>
    </div>
  );
}
