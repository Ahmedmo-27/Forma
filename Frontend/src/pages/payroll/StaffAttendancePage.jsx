import { useCallback, useMemo, useState } from 'react';
import { CalendarDays } from 'lucide-react';
import Layout from '../../components/Layout';
import { Btn, Card, Checkbox, EmptyState, Modal, PageHeader, Select, Table, Tabs, fmtTime } from '../../components/ui';
import usePageTitle from '../../hooks/usePageTitle';
import { useAuth } from '../../context/AuthContext';
import { hasAccess } from '../../lib/access';
import { deleteStaffShift, getStaffAttendance, saveStaffAttendance, saveStaffShift } from '../../api/endpoints';
import { useI18n } from '../../i18n/useI18n';
import { useFormat } from '../../i18n/useFormat';
import { pickValue, tdStyle } from '../retail/retailShared';
import { ATTENDANCE_STATUSES, FormActions, LabeledMenu, MonthPicker, StatusPill, currentPeriod, formStyle, rowStyle, statusLabel, useLoad, usePayDates, useSave, Input } from './payrollShared';
import { NoMatches, roleOptions, useFilters } from './useFilters';

const WEEK = [6, 0, 1, 2, 3, 4, 5]; // Saturday first, as in Egypt

/** Weekday names: 2026-11-01 is a Sunday, day 0. */
function useWeekday() {
  const { fmtDate } = useFormat();
  return (weekday) => fmtDate(`2026-11-0${weekday + 1}T12:00:00Z`, { timeZone: 'UTC', weekday: 'long' });
}

/** "09:05" in Cairo, for a time input. */
const timeValue = (date) => (date ? new Date(date).toLocaleTimeString('en-GB', { timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit' }) : '');

function DayForm({ day, staff, onSaved, onCancel }) {
  const { t } = useI18n();
  const { saving, save } = useSave();
  const [form, setForm] = useState({
    userId: day.userId || '',
    date: day.date || '',
    status: day.status || 'present',
    clockIn: timeValue(day.clockIn),
    clockOut: timeValue(day.clockOut),
    lateMinutes: day.lateMinutes ? String(day.lateMinutes) : '',
    note: day.note || '',
  });
  const set = (field) => (e) => setForm({ ...form, [field]: pickValue(e) });
  const worked = ['present', 'late'].includes(form.status);
  const submit = async (e) => {
    e.preventDefault();
    const body = { ...form, clockIn: form.clockIn || null, clockOut: form.clockOut || null, lateMinutes: form.status === 'late' ? Number(form.lateMinutes) || 0 : 0 };
    if (await save(() => saveStaffAttendance(body), t('Attendance saved'))) onSaved();
  };
  return (
    <form onSubmit={submit} style={formStyle}>
      {!day.userId && (
        <Select fieldStyle={{ marginBottom: 0 }} label={t('Staff member')} value={form.userId} onChange={set('userId')} options={staff.map((person) => ({ value: person._id, label: person.name }))} />
      )}
      <div style={rowStyle}>
        <Input label={t('Date')} type="date" required disabled={Boolean(day.date)} value={form.date} onChange={set('date')} />
        <LabeledMenu label={t('Status')} value={form.status} onChange={set('status')} options={ATTENDANCE_STATUSES.map((status) => ({ value: status, label: t(statusLabel(status)) }))} />
      </div>
      {worked && (
        <div style={rowStyle}>
          <Input label={t('Clock in')} type="time" value={form.clockIn} onChange={set('clockIn')} />
          <Input label={t('Clock out')} type="time" value={form.clockOut} onChange={set('clockOut')} />
        </div>
      )}
      {form.status === 'late' && (
        <Input label={t('Minutes late')} hint={t('Leave empty to count from the shift start.')} type="number" min="1" max="1440" value={form.lateMinutes} onChange={set('lateMinutes')} />
      )}
      <Input label={t('Note (optional)')} maxLength={300} value={form.note} onChange={set('note')} />
      <FormActions saving={saving} disabled={!form.userId || !form.date} onCancel={onCancel} />
    </form>
  );
}

function ShiftForm({ person, shift, onSaved, onCancel }) {
  const { t } = useI18n();
  const weekdayName = useWeekday();
  const { saving, save } = useSave();
  const [days, setDays] = useState(() => Object.fromEntries((shift?.days || []).map((day) => [day.weekday, { start: day.start, end: day.end }])));
  const [graceMinutes, setGrace] = useState(String(shift?.graceMinutes ?? 10));
  const [startsOn, setStartsOn] = useState(shift?.startsOn || `${currentPeriod()}-01`);
  const toggle = (weekday) => setDays((prev) => {
    const { [weekday]: existing, ...rest } = prev;
    if (existing) return rest;
    return { ...prev, [weekday]: { ...(Object.values(prev).at(-1) || { start: '09:00', end: '17:00' }) } };
  });
  const setTime = (weekday, field, value) => setDays({ ...days, [weekday]: { ...days[weekday], [field]: value } });
  const submit = async (e) => {
    e.preventDefault();
    const body = {
      userId: person._id,
      days: Object.entries(days).map(([weekday, times]) => ({ weekday: Number(weekday), ...times })),
      graceMinutes: Number(graceMinutes),
      startsOn,
    };
    if (await save(() => saveStaffShift(body), t('Shift saved'))) onSaved();
  };
  const remove = async () => { if (await save(() => deleteStaffShift(person._id), t('Shift deleted'))) onSaved(); };
  return (
    <form onSubmit={submit} style={formStyle}>
      {WEEK.map((weekday) => (
        <div key={weekday} style={{ display: 'flex', alignItems: 'center', gap: 12, minHeight: 40, flexWrap: 'wrap' }}>
          <div style={{ width: 130 }}><Checkbox id={`shift-${weekday}`} label={weekdayName(weekday)} checked={Boolean(days[weekday])} onChange={() => toggle(weekday)} /></div>
          {days[weekday] && (
            <>
              <Input aria-label={t('Start')} type="time" required value={days[weekday].start} onChange={(e) => setTime(weekday, 'start', e.target.value)} />
              <Input aria-label={t('End')} type="time" required value={days[weekday].end} onChange={(e) => setTime(weekday, 'end', e.target.value)} />
            </>
          )}
        </div>
      ))}
      <div style={rowStyle}>
        <Input label={t('Grace minutes')} hint={t('Arriving within these minutes is on time.')} type="number" min="0" max="240" required value={graceMinutes} onChange={(e) => setGrace(e.target.value)} />
        <Input label={t('Starts on')} hint={t('Days before this are never absences.')} type="date" required value={startsOn} onChange={(e) => setStartsOn(pickValue(e))} />
      </div>
      <FormActions saving={saving} disabled={!Object.keys(days).length} onCancel={onCancel}>
        {shift && <Btn variant="danger" disabled={saving} onClick={remove}>{t('Delete')}</Btn>}
      </FormActions>
    </form>
  );
}

/** Staff attendance by month, and everyone's weekly shift. Team leads can only read. */
export default function StaffAttendancePage() {
  const { t } = useI18n();
  const { user } = useAuth();
  const { dayName } = usePayDates();
  const weekdayName = useWeekday();
  usePageTitle(t('Staff Attendance'));
  const canManage = hasAccess(user, 'staff_attendance');
  const [tab, setTab] = useState('days');
  const [period, setPeriod] = useState(currentPeriod);
  const [editing, setEditing] = useState(null);
  const [shiftFor, setShiftFor] = useState(null);
  const load = useCallback(() => getStaffAttendance(period), [period]);
  const { data, loading, reload } = useLoad(load);

  const staff = useMemo(() => (data?.staff || []).filter((person) => !person.disabled), [data]);
  const personOf = useMemo(() => new Map((data?.staff || []).map((person) => [person._id, person])), [data]);
  const nameOf = (id) => personOf.get(id)?.name;
  const rows = useMemo(() => [
    ...(data?.records || []),
    ...(data?.missed || []).map((day) => ({ ...day, status: 'absent', missed: true })),
  ].sort((a, b) => b.date.localeCompare(a.date)), [data]);
  const shiftOf = (id) => (data?.shifts || []).find((shift) => shift.userId === id);
  const roles = roleOptions((data?.staff || []).map((person) => person.role), t);
  const days = useFilters(rows, [
    { key: 'name', search: true, text: (row) => nameOf(row.userId) },
    { key: 'role', all: t('All roles'), options: roles, match: (row, role) => personOf.get(row.userId)?.role === role },
    { key: 'status', all: t('All statuses'), options: ATTENDANCE_STATUSES.map((status) => ({ value: status, label: t(statusLabel(status)) })), match: (row, status) => row.status === status },
    { key: 'date', all: t('All days'), options: [...new Set(rows.map((row) => row.date))].map((date) => ({ value: date, label: dayName(date) })), match: (row, date) => row.date === date },
  ]);
  const shifts = useFilters(staff, [
    { key: 'name', search: true, text: (person) => person.name },
    { key: 'role', all: t('All roles'), options: roles, match: (person, role) => person.role === role },
    { key: 'shift', all: t('With or without shift'), options: [{ value: 'set', label: t('Shift set') }, { value: 'missing', label: t('No shift') }], match: (person, value) => Boolean(shiftOf(person._id)) === (value === 'set') },
    { key: 'weekday', all: t('All weekdays'), options: WEEK.map((weekday) => ({ value: String(weekday), label: weekdayName(weekday) })), match: (person, weekday) => Boolean(shiftOf(person._id)?.days.some((day) => String(day.weekday) === weekday)) },
  ]);
  const mayEdit = (id) => canManage && (user?.role === 'Owner' || String(id) !== String(user?.id || user?._id));

  return (
    <Layout>
      <PageHeader title={t('Staff Attendance')} backTo="/management" backLabel={t('Management')}>
        {tab === 'days' && <MonthPicker period={period} onChange={setPeriod} />}
      </PageHeader>
      <div className="page-wrap" style={{ paddingTop: 20, paddingBottom: 40 }}>
        <Tabs tabs={[{ id: 'days', label: t('Days') }, { id: 'shifts', label: t('Shifts') }]} active={tab} onChange={setTab} />
        {tab === 'days' && (
          <>
            {canManage && (
              <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 14 }}>
                <Btn size="sm" onClick={() => setEditing({})}>{t('Add a day')}</Btn>
              </div>
            )}
            {days.bar}
            <Card noPad>
              {!loading && !rows.length ? <EmptyState icon={CalendarDays} message={t('No attendance this month')} sub={t('Staff clock in from the My Pay page.')} /> : !loading && !days.shown.length ? <NoMatches /> : (
                <Table loading={loading} headers={[t('Date'), t('Name'), t('Status'), t('Clock in'), t('Clock out'), t('Note'), ' ']}>
                  {days.shown.map((row) => (
                    <tr key={`${row.userId}-${row.date}`}>
                      <td style={tdStyle}>{dayName(row.date)}</td>
                      <td style={{ ...tdStyle, fontWeight: 600, color: 'var(--t1)' }}>{nameOf(row.userId)}</td>
                      <td style={tdStyle}>
                        <StatusPill status={row.status} />
                        {row.lateMinutes > 0 && <span style={{ fontSize: 12, color: 'var(--t4)', marginInlineStart: 6 }}>{t('{count} min', { count: row.lateMinutes })}</span>}
                      </td>
                      <td style={tdStyle}>{fmtTime(row.clockIn)}</td>
                      <td style={tdStyle}>{fmtTime(row.clockOut)}</td>
                      <td style={tdStyle}>{row.missed ? t('Did not clock in') : row.note}</td>
                      <td style={{ ...tdStyle, textAlign: 'end' }}>{mayEdit(row.userId) && <Btn variant="ghost" size="sm" onClick={() => setEditing(row)}>{t('Correct')}</Btn>}</td>
                    </tr>
                  ))}
                </Table>
              )}
            </Card>
          </>
        )}
        {tab === 'shifts' && (
          <>
          {shifts.bar}
          <Card noPad>
            {!loading && staff.length > 0 && !shifts.shown.length ? <NoMatches /> : <Table loading={loading} headers={[t('Name'), t('Days'), t('Grace minutes'), ' ']}>
              {shifts.shown.map((person) => {
                const shift = shiftOf(person._id);
                return (
                  <tr key={person._id}>
                    <td style={{ ...tdStyle, fontWeight: 600, color: 'var(--t1)' }}>{person.name}</td>
                    <td style={tdStyle}>
                      {shift
                        ? WEEK.flatMap((weekday) => shift.days.filter((day) => day.weekday === weekday)).map((day) => `${weekdayName(day.weekday)} ${day.start}–${day.end}`).join(' · ')
                        : t('No shift')}
                    </td>
                    <td style={tdStyle}>{shift ? shift.graceMinutes : '—'}</td>
                    <td style={{ ...tdStyle, textAlign: 'end' }}>{mayEdit(person._id) && <Btn variant="ghost" size="sm" onClick={() => setShiftFor(person)}>{shift ? t('Edit') : t('Set shift')}</Btn>}</td>
                  </tr>
                );
              })}
            </Table>}
          </Card>
          </>
        )}
      </div>
      <Modal open={Boolean(editing)} onClose={() => setEditing(null)} title={editing?.userId ? `${nameOf(editing.userId)} · ${dayName(editing.date)}` : t('Add a day')}>
        {editing && <DayForm day={editing} staff={staff.filter((person) => mayEdit(person._id))} onCancel={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} />}
      </Modal>
      <Modal open={Boolean(shiftFor)} onClose={() => setShiftFor(null)} title={shiftFor ? t('Shift: {name}', { name: shiftFor.name }) : ''}>
        {shiftFor && <ShiftForm person={shiftFor} shift={shiftOf(shiftFor._id)} onCancel={() => setShiftFor(null)} onSaved={() => { setShiftFor(null); reload(); }} />}
      </Modal>
    </Layout>
  );
}
