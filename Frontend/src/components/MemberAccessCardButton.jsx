import { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { CreditCard } from 'lucide-react';
import { Btn, ConfirmDialog, Input, Modal, Spinner } from './ui';
import { issueAccessCard, listAccessCards, revokeAccessCard } from '../api/endpoints';
import { useI18n } from '../i18n/useI18n';
import { useFormat } from '../i18n/useFormat';

/**
 * Access card section on the member profile: the member's physical card
 * (RFID / NFC) for branches in access-card check-in mode. Link a card by
 * tapping it on the desk reader into the field (or typing its number), or
 * generate a number for a printed card; revoke a lost card.
 */
export default function MemberAccessCardButton({ member }) {
  const { t } = useI18n();
  const { fmtDateTime } = useFormat();
  const memberKey = member?._id;
  const [cards, setCards] = useState(null);
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [revoking, setRevoking] = useState(null);

  const load = useCallback(async () => {
    if (!memberKey) return;
    try {
      const res = await listAccessCards(memberKey);
      setCards(res.data?.cards || []);
    } catch {
      setCards([]);
    }
  }, [memberKey]);

  useEffect(() => { load(); }, [load]);

  const active = (cards || []).find((c) => c.status === 'ACTIVE') || null;

  const issue = async ({ generate = false } = {}) => {
    const value = code.trim();
    if (!generate && !value) return;
    if (active && !window.confirm(t('Replace the current card {code}? It will stop working.', { code: active.code }))) return;
    setBusy(true);
    try {
      await issueAccessCard(memberKey, { ...(generate ? {} : { code: value }), replace: Boolean(active) });
      toast.success(t('Access card linked'));
      setCode('');
      await load();
    } catch (err) {
      toast.error(err.response?.data?.message || t('Could not link the card'));
    } finally {
      setBusy(false);
    }
  };

  const revoke = async () => {
    const card = revoking;
    setRevoking(null);
    if (!card) return;
    setBusy(true);
    try {
      await revokeAccessCard(memberKey, card._id, 'Revoked at the front desk');
      toast.success(t('Access card revoked'));
      await load();
    } catch (err) {
      toast.error(err.response?.data?.message || t('Could not revoke the card'));
    } finally {
      setBusy(false);
    }
  };

  if (!memberKey) return null;

  return (
    <>
      <Btn variant="outline" size="sm" onClick={() => setOpen(true)}>
        <CreditCard size={14} aria-hidden /> {active ? t('Access card') : t('Link access card')}
      </Btn>
      <Modal open={open} onClose={() => setOpen(false)} title={t('Access card')} size="sm">
        {cards === null ? (
          <div style={{ display: 'flex', justifyContent: 'center', padding: 16 }}><Spinner /></div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            {active ? (
              <div style={{ padding: 12, borderRadius: 10, border: '1px solid var(--border)', display: 'flex', alignItems: 'center', gap: 10 }}>
                <CreditCard size={18} color="var(--navy)" aria-hidden />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 700, fontSize: 14 }} dir="ltr">{active.code}</div>
                  <div style={{ fontSize: 12, color: 'var(--t4)' }}>
                    {t('Active since {date}', { date: fmtDateTime(active.issuedAt) })}
                  </div>
                </div>
                <Btn variant="danger" size="sm" disabled={busy} onClick={() => setRevoking(active)}>{t('Revoke')}</Btn>
              </div>
            ) : (
              <p style={{ margin: 0, fontSize: 13, color: 'var(--t3)' }}>
                {t('No active card. Tap the card on the desk reader with the field below selected, or type its number.')}
              </p>
            )}

            <form
              onSubmit={(e) => { e.preventDefault(); issue(); }}
              style={{ display: 'flex', gap: 8, alignItems: 'flex-end' }}
            >
              <div style={{ flex: 1 }}>
                <Input
                  label={active ? t('New card number') : t('Card number')}
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  dir="ltr"
                  autoFocus
                />
              </div>
              <Btn type="submit" size="sm" disabled={busy || !code.trim()}>{t('Link')}</Btn>
            </form>
            <Btn variant="outline" size="sm" disabled={busy} onClick={() => issue({ generate: true })}>
              {t('Generate a card number')}
            </Btn>

            {(cards || []).some((c) => c.status === 'REVOKED') && (
              <div>
                <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--t3)', textTransform: 'uppercase', letterSpacing: '0.4px', marginBottom: 6 }}>
                  {t('Revoked cards')}
                </div>
                <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 4 }}>
                  {cards.filter((c) => c.status === 'REVOKED').map((c) => (
                    <li key={c._id} style={{ fontSize: 12, color: 'var(--t4)' }}>
                      <span dir="ltr">{c.code}</span> · {t('Revoked {date}', { date: fmtDateTime(c.revokedAt) })}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </Modal>
      <ConfirmDialog
        open={Boolean(revoking)}
        onClose={() => setRevoking(null)}
        onConfirm={revoke}
        title={t('Revoke access card?')}
        message={t('The card {code} will stop working at every branch.', { code: revoking?.code || '' })}
        confirmLabel={t('Revoke')}
        danger
      />
    </>
  );
}
