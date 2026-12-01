import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { Btn, Modal, Spinner } from './ui';
import { getWhatsAppSendAsUsers } from '../api/endpoints';
import { useI18n } from '../i18n/useI18n';

/**
 * Lets a Sales Manager pick which Sales user to send WhatsApp as.
 * Only connected sessions can be confirmed.
 */
export default function SendAsSalesRepModal({ open, onClose, onConfirm, confirming = false }) {
  const { t } = useI18n();
  const [loading, setLoading] = useState(false);
  const [users, setUsers] = useState([]);
  const [selectedId, setSelectedId] = useState('');

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setSelectedId('');
    setUsers([]);
    getWhatsAppSendAsUsers()
      .then((res) => {
        if (cancelled) return;
        setUsers(Array.isArray(res?.data?.users) ? res.data.users : []);
      })
      .catch(() => {
        if (!cancelled) {
          toast.error(t('Could not load sales reps'));
          setUsers([]);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, [open, t]);

  const selected = users.find((u) => u.id === selectedId);
  const canConfirm = Boolean(selected && selected.whatsappStatus === 'connected' && !confirming);

  const handleConfirm = () => {
    if (!canConfirm || !selected) return;
    onConfirm?.(selected);
  };

  return (
    <Modal
      open={open}
      onClose={confirming ? () => {} : onClose}
      title={t('Send as sales rep')}
      size="md"
      footer={(
        <>
          <Btn variant="ghost" size="sm" onClick={onClose} disabled={confirming}>{t('Cancel')}</Btn>
          <Btn
            variant="success"
            size="sm"
            onClick={handleConfirm}
            disabled={!canConfirm}
          >
            {confirming ? t('Sending…') : t('Send as selected')}
          </Btn>
        </>
      )}
    >
      {loading ? (
        <div style={{ display: 'flex', justifyContent: 'center', padding: 32 }}>
          <Spinner />
        </div>
      ) : users.length === 0 ? (
        <div style={{ padding: '12px 0', color: 'var(--t3)', fontSize: 13, lineHeight: 1.45 }}>
          {t('No sales reps found in this gym.')}
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <p style={{ margin: 0, fontSize: 13, color: 'var(--t3)', lineHeight: 1.45 }}>
            {t('The recipient will see the selected sales rep’s WhatsApp number — not yours.')}
          </p>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 320, overflowY: 'auto' }}>
            {users.map((user) => {
              const connected = user.whatsappStatus === 'connected';
              const isSelected = selectedId === user.id;
              return (
                <button
                  key={user.id}
                  type="button"
                  disabled={!connected || confirming}
                  onClick={() => setSelectedId(user.id)}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 12,
                    padding: '10px 12px',
                    borderRadius: 8,
                    border: `1px solid ${isSelected ? 'var(--navy)' : 'var(--border)'}`,
                    background: isSelected ? 'color-mix(in srgb, var(--navy) 8%, var(--card))' : 'var(--card)',
                    cursor: connected && !confirming ? 'pointer' : 'not-allowed',
                    opacity: connected ? 1 : 0.55,
                    textAlign: 'left',
                    fontFamily: 'inherit',
                  }}
                >
                  <span style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
                    <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--t1)' }}>{user.name || t('Unnamed')}</span>
                    <span style={{ fontSize: 12, color: 'var(--t3)' }}>
                      {user.phone || t('No linked WhatsApp number')}
                    </span>
                  </span>
                  <span
                    style={{
                      flexShrink: 0,
                      fontSize: 11,
                      fontWeight: 700,
                      letterSpacing: '0.3px',
                      textTransform: 'uppercase',
                      color: connected ? '#166534' : '#92400e',
                      background: connected ? '#dcfce7' : '#fef3c7',
                      borderRadius: 999,
                      padding: '3px 8px',
                    }}
                  >
                    {connected ? t('Connected') : t('Disconnected')}
                  </span>
                </button>
              );
            })}
          </div>
          {users.every((u) => u.whatsappStatus !== 'connected') && (
            <p style={{ margin: 0, fontSize: 12, color: '#92400e', lineHeight: 1.45 }}>
              {t('None of your sales reps have WhatsApp connected. Ask them to connect first.')}
            </p>
          )}
        </div>
      )}
    </Modal>
  );
}
