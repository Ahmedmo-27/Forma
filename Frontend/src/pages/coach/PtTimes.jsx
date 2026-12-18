import { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import Layout from '../../components/Layout';
import usePageTitle from '../../hooks/usePageTitle';
import { Alert, Btn, Card, CardHeader, CardListSkeleton, EmptyState, Input, Modal, PageHeader, Select, Switch } from '../../components/ui';
import { useAuth } from '../../context/AuthContext';
import { useI18n } from '../../i18n/useI18n';
import { useFormat } from '../../i18n/useFormat';
import { addPtBooking, createPtSlots, getPtSlots, resolvePtBooking, updatePtSlot } from '../../api/ptBooking';

/**
 * PT times: a coach offers 1:1 times, members with active PT book them in the app, and the coach handles late
 * cancels and no-shows. The limit per time shows here only; the app shows just whether a time can be booked.
 */
const MANAGERS = ['Head Coach', 'Owner', 'General Manager'];
const HOUR_MS = 60 * 60 * 1000;
const pad = (n) => String(n).padStart(2, '0');
const keyOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const shiftDays = (key, days) => {
  const d = new Date(`${key}T12:00:00`);
  d.setDate(d.getDate() + days);
  return keyOf(d);
};
const errText = (err, fallback) => err?.response?.data?.message || fallback;

function AddTimesModal({ coachId, onClose, onSaved }) {
  const { t } = useI18n();
  const [form, setForm] = useState({ date: keyOf(new Date()), start: '18:00', minutes: '60', repeatWeeks: '1', max: '1', allowOverMax: false });
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e?.target ? e.target.value : e }));

  const save = async () => {
    setBusy(true);
    try {
      const { data } = await createPtSlots({
        coachId,
        date: form.date,
        start: form.start,
        minutes: Number(form.minutes),
        repeatWeeks: Number(form.repeatWeeks),
        max: form.max === '' ? null : Number(form.max),
        allowOverMax: form.allowOverMax,
      });
      toast.success(t('{count} times added', { count: data.created }));
      onSaved();
    } catch (err) {
      toast.error(errText(err, t('Could not add the times')));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title={t('Add PT times')}
      onClose={onClose}
      footer={<><Btn variant="ghost" onClick={onClose}>{t('Cancel')}</Btn><Btn onClick={save} disabled={busy}>{t('Add')}</Btn></>}
    >
      <div style={{ display: 'grid', gap: 12 }}>
        <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))' }}>
          <Input label={t('First day')} type="date" value={form.date} onChange={set('date')} />
          <Input label={t('Starts at')} type="time" value={form.start} onChange={set('start')} />
          <Select label={t('Length')} value={form.minutes} onChange={set('minutes')}>
            {[30, 45, 60, 75, 90, 120].map((m) => <option key={m} value={m}>{t('{count} min', { count: m })}</option>)}
          </Select>
          <Select label={t('Repeat')} value={form.repeatWeeks} onChange={set('repeatWeeks')}>
            <option value="1">{t('Only this day')}</option>
            {[2, 4, 6, 8, 12].map((w) => <option key={w} value={w}>{t('Every week for {count} weeks', { count: w })}</option>)}
          </Select>
          <Input
            label={t('Most members')}
            type="number"
            min={1}
            max={50}
            value={form.max}
            onChange={set('max')}
            hint={t('Leave empty for no limit. Members never see this number.')}
          />
        </div>
        <Switch
          label={t('Members can book past the limit')}
          hint={t('When off, only you can add someone to a full time.')}
          checked={form.allowOverMax}
          onChange={set('allowOverMax')}
        />
      </div>
    </Modal>
  );
}

function BookingRow({ booking, slot, cutoffHours, onDone }) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const started = new Date(slot.startAt) <= new Date();
  const late = Date.now() > new Date(slot.startAt).getTime() - cutoffHours * HOUR_MS;
  const statusText = {
    booked: started ? t('Missed') : t('Booked'),
    attended: t('Checked in'),
    used: t('Session used'),
  }[booking.status] || booking.status;

  const resolve = async (useSession) => {
    setBusy(true);
    try {
      await resolvePtBooking(booking.id, useSession);
      toast.success(useSession ? t('Session marked used') : t('Booking cancelled'));
      onDone();
    } catch (err) {
      toast.error(errText(err, t('Could not update the booking')));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, padding: '6px 0', borderTop: '1px solid var(--border)' }}>
      <div style={{ flex: '1 1 160px', fontSize: 13 }}>
        <bdi style={{ fontWeight: 600 }}>{booking.name}</bdi>
        {booking.systemId != null && <span style={{ color: 'var(--t3)' }}> #{booking.systemId}</span>}
        <span style={{ color: 'var(--t3)' }}> · {statusText}</span>
      </div>
      {booking.status === 'booked' && (
        <>
          <Btn size="sm" variant="ghost" disabled={busy} onClick={() => resolve(false)}>{t('Cancel booking')}</Btn>
          {late && (
            <Btn size="sm" variant="secondary" disabled={busy} onClick={() => resolve(true)}
              title={t('Late cancel or no-show: uses one PT session, as a check-in would')}>
              {t('Mark session used')}
            </Btn>
          )}
        </>
      )}
    </div>
  );
}

function SlotCard({ slot, clients, cutoffHours, onChanged }) {
  const { t } = useI18n();
  const { fmtDate } = useFormat();
  const [memberId, setMemberId] = useState('');
  const [busy, setBusy] = useState(false);
  const active = slot.bookings.filter((b) => b.status !== 'cancelled');
  const booked = active.filter((b) => b.status === 'booked' || b.status === 'attended').length;
  const closed = slot.status === 'closed';
  const past = new Date(slot.startAt) <= new Date();
  const free = clients.filter((c) => !active.some((b) => b.memberId === c.id));

  const run = async (fn, ok) => {
    setBusy(true);
    try {
      await fn();
      if (ok) toast.success(ok);
      onChanged();
    } catch (err) {
      toast.error(errText(err, t('Something went wrong')));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ border: '1px solid var(--border)', borderRadius: 10, padding: 10, opacity: closed ? 0.65 : 1 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
        <div style={{ flex: '1 1 160px' }}>
          <b>{fmtDate(slot.startAt, { hour: '2-digit', minute: '2-digit' })}</b>
          {' – '}{fmtDate(slot.endAt, { hour: '2-digit', minute: '2-digit' })}
          <span style={{ color: 'var(--t3)', fontSize: 12 }}>
            {' · '}{slot.max ? t('{count} of {max} booked', { count: booked, max: slot.max }) : t('{count} booked', { count: booked })}
            {slot.max && slot.allowOverMax ? ` · ${t('can go over')}` : ''}
            {closed ? ` · ${t('Closed')}` : ''}
          </span>
        </div>
        {!past && (
          <Btn size="sm" variant="ghost" disabled={busy}
            onClick={() => run(() => updatePtSlot(slot.id, { status: closed ? 'open' : 'closed' }), closed ? t('Time reopened') : t('Time closed'))}>
            {closed ? t('Reopen') : t('Close')}
          </Btn>
        )}
      </div>
      {closed && active.length === 0 && !past && <div style={{ fontSize: 12, color: 'var(--t3)' }}>{t('Closing a time cancels its bookings and tells each member.')}</div>}
      {active.map((b) => (
        <BookingRow key={b.id} booking={b} slot={slot} cutoffHours={cutoffHours} onDone={onChanged} />
      ))}
      {!closed && !past && free.length > 0 && (
        <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end', marginTop: 8 }}>
          <div style={{ flex: 1 }}>
            <Select value={memberId} onChange={(e) => setMemberId(e.target.value)} placeholder={t('Add a PT client')}>
              <option value="">{t('Add a PT client')}</option>
              {free.map((c) => <option key={c.id} value={c.id}>{c.systemId != null ? `${c.name} #${c.systemId}` : c.name}</option>)}
            </Select>
          </div>
          <Btn size="sm" disabled={!memberId || busy}
            onClick={() => run(() => addPtBooking(slot.id, memberId).then(() => setMemberId('')), t('Client added'))}>
            {t('Add')}
          </Btn>
        </div>
      )}
    </div>
  );
}

export default function PtTimes() {
  const { t } = useI18n();
  const { fmtDate } = useFormat();
  const { user } = useAuth();
  usePageTitle(t('PT times'));
  const manager = MANAGERS.includes(user?.role);
  const [from, setFrom] = useState(() => keyOf(new Date()));
  const [coachId, setCoachId] = useState(manager ? '' : String(user?._id || user?.id || ''));
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [adding, setAdding] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await getPtSlots({ from, days: 7, ...(coachId ? { coachId } : {}) });
      setData(res.data);
      setError(null);
      if (!coachId && res.data.coachId) setCoachId(res.data.coachId);
    } catch (err) {
      setError(errText(err, t('Could not load PT times')));
    }
  }, [from, coachId, t]);

  useEffect(() => { load(); }, [load]);

  const days = Array.from({ length: 7 }, (_, i) => shiftDays(from, i));
  const byDay = new Map(days.map((d) => [d, []]));
  for (const slot of data?.slots || []) byDay.get(keyOf(new Date(slot.startAt)))?.push(slot);
  const cutoffHours = data?.cancelCutoffHours ?? 12;

  return (
    <Layout>
      <PageHeader title={t('PT times')}>
        <Btn onClick={() => setAdding(true)} disabled={!coachId}><Plus size={16} aria-hidden="true" /> {t('Add times')}</Btn>
      </PageHeader>
      <div style={{ display: 'grid', gap: 16 }}>
        <Card>
          <p style={{ fontSize: 13, color: 'var(--t3)', margin: '0 0 12px' }}>
            {t('Times your PT clients can book in the app. A session is used when they check in at the desk.')}
          </p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'flex-end' }}>
            {manager && (
              <div style={{ minWidth: 220 }}>
                <Select label={t('Coach')} value={coachId} onChange={(e) => setCoachId(e.target.value)}>
                  {(data?.coaches || []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </Select>
              </div>
            )}
            <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <Btn size="sm" variant="ghost" title={t('Previous week')} onClick={() => setFrom(shiftDays(from, -7))}><ChevronLeft size={16} aria-hidden="true" /></Btn>
              <span style={{ fontSize: 13, fontWeight: 600 }}>
                {fmtDate(`${from}T12:00:00`, { day: 'numeric', month: 'short' })} – {fmtDate(`${days[6]}T12:00:00`, { day: 'numeric', month: 'short' })}
              </span>
              <Btn size="sm" variant="ghost" title={t('Next week')} onClick={() => setFrom(shiftDays(from, 7))}><ChevronRight size={16} aria-hidden="true" /></Btn>
            </div>
          </div>
        </Card>
        {error && <Alert type="error">{error}</Alert>}
        {!error && !data && <CardListSkeleton />}
        {data && !data.slots.length && (
          <EmptyState message={t('No PT times this week')} sub={t('Add the times you are free for 1:1 sessions. You can repeat them every week.')} />
        )}
        {data && data.slots.length > 0 && days.filter((d) => byDay.get(d).length).map((d) => (
          <Card key={d}>
            <CardHeader title={fmtDate(`${d}T12:00:00`, { weekday: 'long', day: 'numeric', month: 'long' })} />
            <div style={{ display: 'grid', gap: 10 }}>
              {byDay.get(d).map((slot) => (
                <SlotCard key={slot.id} slot={slot} clients={data.clients || []} cutoffHours={cutoffHours} onChanged={load} />
              ))}
            </div>
          </Card>
        ))}
      </div>
      {adding && <AddTimesModal coachId={coachId} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); load(); }} />}
    </Layout>
  );
}
