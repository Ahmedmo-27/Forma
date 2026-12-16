import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { Modal, Btn, Spinner, Input, Select } from './ui';
import { getDropInPricing, recordSessionDropIn, searchMembersQuick } from '../api/endpoints';
import { useTenant } from '../context/TenantContext';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../i18n/useI18n';
import useDebounce from '../hooks/useDebounce';
import { formatSystemId } from '../lib/systemId';

// Must match SALES_ASSIGNEE_ROLES on the server (utils/salesAssignment.js).
const CREDITED_ROLES = ['Sales', 'Sales Manager', 'General Manager'];
const EMPTY = { guestName: '', guestPhone: '', paymentMethod: 'cash', amount: '', note: '' };

/**
 * Drop-in for one schedule slot: a member found by Member ID, or a guest
 * (an existing guest record, or a new one from name + phone).
 * Same endpoint as the Drop-ins page, so the drop-in contract, roster seat,
 * profile activity and sales credit are recorded the same way.
 */
export default function SlotDropInModal({ slot, open, onClose, onRecorded }) {
  const { t } = useI18n();
  const { currency } = useTenant();
  const { user } = useAuth();
  const [mode, setMode] = useState('member');
  const [form, setForm] = useState(EMPTY);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [person, setPerson] = useState(null);
  const [price, setPrice] = useState(null);
  const [busy, setBusy] = useState(false);
  const debounced = useDebounce(query, 300);

  useEffect(() => {
    if (!open) return;
    setMode('member');
    setForm(EMPTY);
    setQuery('');
    setResults([]);
    setPerson(null);
    setPrice(null);
    const sessionId = String(slot?.sessionId?._id || slot?.sessionId || '');
    getDropInPricing()
      .then((res) => {
        const data = res.data || {};
        const row = (data.sessions || []).find((r) => String(r.sessionId) === sessionId);
        setPrice(row || { resolvedPrice: data.defaults?.defaultSessionDropInPrice || 0, allowDropIn: true });
      })
      .catch(() => setPrice({ resolvedPrice: 0, allowDropIn: true }));
  }, [open, slot]);

  useEffect(() => {
    const q = debounced.trim();
    if (person || q.length < (mode === 'member' ? 1 : 2)) {
      setResults([]);
      return undefined;
    }
    const controller = new AbortController();
    setSearching(true);
    // Member mode looks up the Member ID only; guest mode finds existing guest records.
    searchMembersQuick(q, {
      signal: controller.signal,
      ...(mode === 'member' ? { field: 'id' } : { status: 'guest' }),
    })
      .then((res) => setResults((res.data?.members ?? []).slice(0, 8)))
      .catch(() => {})
      .finally(() => setSearching(false));
    return () => controller.abort();
  }, [debounced, mode, person]);

  const switchMode = (next) => {
    setMode(next);
    setPerson(null);
    setQuery('');
    setResults([]);
    setForm((f) => ({ ...f, guestName: '', guestPhone: '' }));
  };

  const pick = (m) => {
    setPerson(m);
    setResults([]);
  };

  const onRoster = person && (slot?.attendees || []).some((a) => String(a.memberId?._id || a.memberId) === String(person._id));
  const disabledForSession = price?.allowDropIn === false;
  const creditedToMe = CREDITED_ROLES.includes(user?.role);

  const submit = async () => {
    if (mode === 'member' && !person) return toast.error(t('Select a member'));
    if (mode === 'guest' && !person) {
      if (!form.guestName.trim()) return toast.error(t('Guest name is required'));
      if (!form.guestPhone.trim()) return toast.error(t('Guest phone number is required'));
    }
    setBusy(true);
    try {
      const payload = { slotId: slot._id, paymentMethod: form.paymentMethod, note: form.note };
      if (form.amount !== '') payload.amount = Number(form.amount);
      if (person) payload.memberId = person._id;
      else {
        payload.guestName = form.guestName.trim();
        payload.guestPhone = form.guestPhone.trim();
      }
      const res = await recordSessionDropIn(payload);
      toast.success(res.data?.checkedIn === false
        ? t('Payment recorded. The place is secured; check them in from the class when check-in opens.')
        : t('Session drop-in recorded'));
      if (res.data?.guestCreated && res.data.member) {
        toast.success(t('Guest record created for {name}', { name: res.data.member.name }));
      } else if (res.data?.linkedExisting && res.data.member) {
        toast(t('Phone matched {name} — drop-in added to their profile', { name: res.data.member.name }));
      }
      onRecorded?.();
      onClose();
    } catch (err) {
      toast.error(err.response?.data?.message || t('Failed to record drop-in'));
    } finally {
      setBusy(false);
    }
  };

  if (!open || !slot) return null;

  const listPrice = price?.resolvedPrice ?? 0;
  const blocked = disabledForSession
    ? t('Drop-in is disabled for this session')
    : onRoster ? t('Already on this session') : null;

  const resultList = results.map((m) => (
    <button
      key={m._id}
      type="button"
      onClick={() => pick(m)}
      style={{
        textAlign: 'start', padding: '8px 10px', borderRadius: 8, fontSize: 13,
        border: '1px solid var(--border)', background: 'var(--card)', cursor: 'pointer',
      }}
    >
      <strong>{m.name}</strong>
      <span style={{ color: 'var(--t3)', marginInlineStart: 8 }} dir="ltr">
        {m.memberId ? `#${m.memberId}` : formatSystemId(m.systemId || '')}
      </span>
    </button>
  ));

  const chosen = person && (
    <div style={{ fontSize: 13, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
      {mode === 'guest' ? t('Linked guest') : t('Selected')}: {person.name}
      {person.memberId && <span style={{ color: 'var(--t3)', fontWeight: 500 }} dir="ltr">#{person.memberId}</span>}
      <Btn variant="ghost" size="xs" onClick={() => { setPerson(null); setQuery(''); }}>{t('Clear')}</Btn>
    </div>
  );

  return (
    <Modal
      open={open}
      onClose={busy ? undefined : onClose}
      title={t('Drop-in · {name}', { name: slot.sessionId?.name || t('Session') })}
      footer={(
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <Btn variant="outline" size="sm" onClick={onClose} disabled={busy}>{t('Cancel')}</Btn>
          <Btn variant="blue" size="sm" onClick={submit} disabled={busy || !price || Boolean(blocked)}>
            {busy ? <Spinner size="sm" /> : t('Record drop-in')}
          </Btn>
        </div>
      )}
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'flex', gap: 8 }}>
          <Btn variant={mode === 'member' ? 'blue' : 'outline'} size="xs" onClick={() => switchMode('member')}>{t('Member')}</Btn>
          <Btn variant={mode === 'guest' ? 'blue' : 'outline'} size="xs" onClick={() => switchMode('guest')}>{t('Guest')}</Btn>
        </div>

        {mode === 'member' ? (
          person ? chosen : (
            <>
              <Input
                label={t('Member ID *')}
                value={query}
                inputMode="numeric"
                autoFocus
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t('Search by member ID')}
              />
              {searching && <Spinner size="sm" />}
              {resultList}
              {!searching && debounced.trim() && !results.length && (
                <div style={{ fontSize: 12, color: 'var(--t3)' }}>{t('No member with this ID')}</div>
              )}
            </>
          )
        ) : person ? chosen : (
          <>
            <Input
              label={t('Guest name *')}
              value={form.guestName}
              onChange={(e) => { setForm({ ...form, guestName: e.target.value }); setQuery(e.target.value); }}
              placeholder={t('Walk-in guest name')}
            />
            <Input
              label={t('Phone number *')}
              type="tel"
              value={form.guestPhone}
              onChange={(e) => {
                setForm({ ...form, guestPhone: e.target.value });
                if (e.target.value.trim().length >= 4) setQuery(e.target.value);
              }}
              placeholder={t('Guest phone')}
              hint={t('A guest already on the system with this phone is used instead of creating a new one.')}
            />
            {results.length > 0 && (
              <div style={{ fontSize: 12, color: 'var(--t3)' }}>{t('Already a guest? Pick them to add this to their activity.')}</div>
            )}
            {resultList}
          </>
        )}

        <div style={{
          padding: '10px 12px', borderRadius: 8, fontSize: 13, fontWeight: 600,
          background: blocked
            ? 'color-mix(in srgb, var(--red, #d33) 10%, var(--card))'
            : 'color-mix(in srgb, var(--navy) 6%, var(--card))',
        }}>
          {blocked || (price ? `${t('Price')}: ${listPrice} ${currency}` : <Spinner size="sm" />)}
        </div>

        <div className="grid-2">
          <Select label={t('Payment')} value={form.paymentMethod} onChange={(e) => setForm({ ...form, paymentMethod: e.target.value })}>
            <option value="cash">{t('Cash')}</option>
            <option value="card">{t('Card')}</option>
            <option value="wallet">{t('Wallet')}</option>
          </Select>
          <Input
            label={t('Amount override ({currency})', { currency })}
            type="number"
            min="0"
            value={form.amount}
            placeholder={String(listPrice)}
            onChange={(e) => setForm({ ...form, amount: e.target.value })}
          />
        </div>
        <Input label={t('Note')} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />
        <div style={{ fontSize: 12, color: 'var(--t3)' }}>
          {creditedToMe
            ? t('Recorded as a drop-in contract and credited to you.')
            : t('Recorded as a drop-in contract and credited to the person\'s sales rep, or to the General Manager if they have none.')}
        </div>
      </div>
    </Modal>
  );
}
