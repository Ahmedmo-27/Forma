import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import toast from 'react-hot-toast';
import { format, addDays } from 'date-fns';
import { Modal, Btn, Spinner, Input, Select, EmptyState } from '../../../components/ui';
import { getDropInPricing, getSchedule, recordSessionDropIn } from '../../../api/endpoints';
import { useTenant } from '../../../context/TenantContext';
import { useI18n } from '../../../i18n/useI18n';
import { useMemberDates } from '../useMemberDates';

const DAYS_AHEAD = 6;

function slotSessionId(slot) {
  return slot?.sessionId?._id || slot?.sessionId || null;
}

/**
 * Record a session drop-in for the member/guest whose profile is open.
 * Uses the same endpoint as the Drop-ins page, so the DropIn record, roster
 * seat, profile log and sales credit are all created the same way.
 */
export default function AddDropInModal({ open, onClose, memberId, memberName, onRecorded }) {
  const { t } = useI18n();
  const { currency } = useTenant();
  const { fmtDate, fmtTime } = useMemberDates();

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [slots, setSlots] = useState([]);
  const [pricing, setPricing] = useState(null);
  const [slotId, setSlotId] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('cash');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');

  useEffect(() => {
    if (!open) return undefined;
    let cancelled = false;
    setSlotId('');
    setPaymentMethod('cash');
    setAmount('');
    setNote('');
    (async () => {
      setLoading(true);
      try {
        const from = format(new Date(), 'yyyy-MM-dd');
        const to = format(addDays(new Date(), DAYS_AHEAD), 'yyyy-MM-dd');
        const [schedRes, priceRes] = await Promise.all([getSchedule({ from, to }), getDropInPricing()]);
        if (cancelled) return;
        const now = Date.now();
        setSlots(
          (schedRes.data?.slots || [])
            .filter((s) => s.status === 'scheduled')
            // Allow late arrivals for sessions still running; drop ones already over.
            .filter((s) => !s.endAt || new Date(s.endAt).getTime() >= now)
            .sort((a, b) => new Date(a.startAt) - new Date(b.startAt)),
        );
        setPricing(priceRes.data || null);
      } catch (err) {
        if (!cancelled) toast.error(err.response?.data?.message || t('Failed to load sessions'));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [open, t]);

  const alreadyBooked = (s) => (s.attendees || []).some((a) => String(a.memberId) === String(memberId));
  const spotsLeft = (s) => Math.max(0, (s.capacity || 0) - (s.attendees || []).length);

  const selected = useMemo(
    () => slots.find((s) => String(s._id) === String(slotId)) || null,
    [slots, slotId],
  );

  const priceRow = useMemo(() => {
    if (!selected || !pricing) return null;
    const sessionId = slotSessionId(selected);
    return (pricing.sessions || []).find((r) => String(r.sessionId) === String(sessionId)) || {
      resolvedPrice: pricing.defaults?.defaultSessionDropInPrice || 0,
      allowDropIn: true,
    };
  }, [selected, pricing]);

  const blockedReason = (() => {
    if (!selected) return null;
    if (priceRow?.allowDropIn === false) return t('Drop-in is disabled for this session');
    if (alreadyBooked(selected)) return t('Already on this session');
    if (spotsLeft(selected) <= 0) return t('This slot has no remaining spots');
    return null;
  })();

  const slotLabel = (s) => {
    const parts = [
      `${fmtDate(s.startAt)} · ${fmtTime(s.startAt)}`,
      s.sessionId?.name || t('Session'),
      s.locationId?.name || '',
    ].filter(Boolean);
    let label = parts.join(' · ');
    if (alreadyBooked(s)) label += ` — ${t('Already on this session')}`;
    else if (spotsLeft(s) <= 0) label += ` — ${t('Full')}`;
    else label += ` — ${t('{count} spots left', { count: spotsLeft(s) })}`;
    return label;
  };

  const submit = async () => {
    if (!selected) {
      toast.error(t('Select a session slot'));
      return;
    }
    if (blockedReason) {
      toast.error(blockedReason);
      return;
    }
    setBusy(true);
    try {
      const payload = { slotId: selected._id, memberId, paymentMethod, note };
      if (amount !== '') payload.amount = Number(amount);
      const res = await recordSessionDropIn(payload);
      toast.success(res.data?.checkedIn === false
        ? t('Payment recorded. The place is secured; check them in from the class when check-in opens.')
        : t('Session drop-in recorded'));
      onRecorded?.();
      onClose();
    } catch (err) {
      toast.error(err.response?.data?.message || t('Failed to record drop-in'));
    } finally {
      setBusy(false);
    }
  };

  const listPrice = priceRow?.resolvedPrice ?? 0;

  if (!open) return null;

  // Portal to <body>: the profile tabs sit in a stacking context that the
  // fixed mobile nav would otherwise paint over.
  return createPortal(
    <Modal
      open={open}
      onClose={busy ? undefined : onClose}
      title={t('Add drop-in')}
      footer={(
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <Btn variant="outline" size="sm" onClick={onClose} disabled={busy}>{t('Cancel')}</Btn>
          <Btn variant="blue" size="sm" onClick={submit} disabled={busy || loading || !selected || Boolean(blockedReason)}>
            {busy ? <Spinner size="sm" /> : t('Record drop-in')}
          </Btn>
        </div>
      )}
    >
      {loading ? (
        <div style={{ padding: 30, display: 'flex', justifyContent: 'center' }}><Spinner /></div>
      ) : !slots.length ? (
        <EmptyState message={t('No upcoming session slots')} sub={t('Add slots to the session schedule first.')} />
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ fontSize: 13, color: 'var(--t2)' }}>
            {t('Which class is {name} attending?', { name: memberName || t('this person') })}
          </div>
          <Select label={t('Session slot *')} value={slotId} onChange={(e) => setSlotId(e.target.value)}>
            <option value="">{t('Select a session slot')}</option>
            {slots.map((s) => (
              <option key={s._id} value={s._id}>{slotLabel(s)}</option>
            ))}
          </Select>

          {selected && (
            <div style={{
              padding: '10px 12px', borderRadius: 8, fontSize: 13, fontWeight: 600,
              background: blockedReason
                ? 'color-mix(in srgb, var(--red, #d33) 10%, var(--card))'
                : 'color-mix(in srgb, var(--navy) 6%, var(--card))',
            }}>
              {blockedReason || `${t('Price')}: ${listPrice} ${currency}`}
            </div>
          )}

          <div className="grid-2">
            <Select label={t('Payment')} value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value)}>
              <option value="cash">{t('Cash')}</option>
              <option value="card">{t('Card')}</option>
              <option value="wallet">{t('Wallet')}</option>
            </Select>
            <Input
              label={t('Amount override ({currency})', { currency })}
              type="number"
              min="0"
              value={amount}
              placeholder={String(listPrice)}
              onChange={(e) => setAmount(e.target.value)}
            />
          </div>
          <Input label={t('Note')} value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
      )}
    </Modal>,
    document.body,
  );
}
