import { useCallback, useMemo, useState } from 'react';
import { Navigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import { addDays, format, isSameDay, startOfDay } from 'date-fns';
import { ar as arLocale } from 'date-fns/locale';
import { DayPicker } from 'react-day-picker';
import { ar as dayPickerAr } from 'react-day-picker/locale';
import { CalendarDays, ChevronDown, ChevronUp, Pencil, Trash2 } from 'lucide-react';
import usePageTitle from '../../hooks/usePageTitle';
import useLocationEffect from '../../hooks/useLocationEffect';
import Layout from '../../components/Layout';
import {
  PageHeader, Card, Btn, Spinner, Modal, ConfirmDialog,
  Input, Select, EmptyState, Table,
} from '../../components/ui';
import DatePicker from '../../components/DatePicker';
import ClassCheckInModal from '../../components/ClassCheckInModal';
import SlotWaitlistPanel from '../../components/SlotWaitlistPanel';
import SlotDropInModal from '../../components/SlotDropInModal';
import { useAuth } from '../../context/AuthContext';
import { hasAccess } from '../../lib/access';
import { hasManagementAccess } from '../../lib/managementAccess';
import {
  getSchedule, getSessionSeries, getSessionSlot, getAppBookings,
  createSessionSeries, updateSessionSeries, deleteSessionSeries,
  createSessionSlot, updateSessionSlot, cancelSessionSlot, getSessions, listLocations, getCoachTeam,
} from '../../api/endpoints';
import { useTenant } from '../../context/TenantContext';
import { useLocationScope, ALL_LOCATIONS } from '../../context/LocationContext';
import { useI18n } from '../../i18n/useI18n';
import 'react-day-picker/style.css';
import './SessionSchedule.css';

// Day name keys are passed through t() at render time.
const DAYS = [
  { value: 0, dayKey: 'Sunday' },
  { value: 1, dayKey: 'Monday' },
  { value: 2, dayKey: 'Tuesday' },
  { value: 3, dayKey: 'Wednesday' },
  { value: 4, dayKey: 'Thursday' },
  { value: 5, dayKey: 'Friday' },
  { value: 6, dayKey: 'Saturday' },
];

const EMPTY_FORM = {
  isRecurring: false,
  sessionId: '',
  locationId: '',
  coachIds: [],
  guestCoachName: '',
  slotDate: format(new Date(), 'yyyy-MM-dd'),
  dayOfWeek: '2',
  startTimeLocal: '18:00',
  durationMinutes: '60',
  capacity: '20',
  effectiveFrom: format(new Date(), 'yyyy-MM-dd'),
  effectiveUntil: '',
};

function formatCoachLabel(coachIds, guestCoachName, guestSuffix = ' (Guest)') {
  const names = (coachIds || []).map((c) => c?.name || c).filter(Boolean);
  const guest = String(guestCoachName || '').trim();
  if (guest) names.push(`${guest}${guestSuffix}`);
  return names.join(', ') || '—';
}

function slotCapacity(slot) {
  const capacity = Number(slot.capacity) || 0;
  // Seats held by member app bookings count as taken until the person checks in.
  const booked = (Array.isArray(slot.attendees) ? slot.attendees.length : 0) + (Number(slot.bookedCount) || 0);
  return {
    capacity,
    booked,
    available: Math.max(0, capacity - booked),
  };
}

function dateKey(date) {
  return format(date, 'yyyy-MM-dd');
}

export default function SessionSchedule() {
  const { t, lang, isRtl } = useI18n();
  const { hasSessions, timezone, hasFeature, allowsSessionDropIns } = useTenant();
  const { user } = useAuth();
  // Every role sees the timetable. These mirror what scheduleRoutes accepts for the rest.
  const canManage = hasAccess(user, 'packages');
  const isDesk = hasAccess(user, 'check_in') && user?.role !== 'Coach';
  const canCheckIn = (slot) => isDesk || (hasAccess(user, 'class_checkin')
    && (user?.role !== 'Coach' || (slot.coachIds || []).some((c) => String(c?._id || c) === String(user?._id || user?.id))));
  // Same roles the drop-in and app booking endpoints accept.
  const isBookingDesk = ['Receptionist', 'Owner', 'Sales Manager', 'Sales', 'General Manager'].includes(user?.role);
  const canDropIn = Boolean(allowsSessionDropIns)
    && hasAccess(user, ['check_in', 'packages'])
    && isBookingDesk;
  const { selectedLocationId } = useLocationScope();
  usePageTitle(t('Schedule'));
  const coachingEnabled = hasFeature('coaching');

  const formatOptions = lang === 'ar' ? { locale: arLocale } : undefined;
  const today = startOfDay(new Date());

  const [selectedDate, setSelectedDate] = useState(() => today);
  const [slots, setSlots] = useState([]);
  const [canSeeAttendance, setCanSeeAttendance] = useState(false);
  const [series, setSeries] = useState([]);
  const [sessions, setSessions] = useState([]);
  const [locations, setLocations] = useState([]);
  const [coaches, setCoaches] = useState([]);
  const [branchFilter, setBranchFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [showRecurring, setShowRecurring] = useState(false);

  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [formErrors, setFormErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const [editSeries, setEditSeries] = useState(null);
  const [editSlot, setEditSlot] = useState(null);
  const [attendanceSlot, setAttendanceSlot] = useState(null);
  const [attendanceRows, setAttendanceRows] = useState([]);
  const [appBookings, setAppBookings] = useState([]);
  const [attendanceLoading, setAttendanceLoading] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleteSlotTarget, setDeleteSlotTarget] = useState(null);
  const [busy, setBusy] = useState(false);
  const [checkInSlotId, setCheckInSlotId] = useState(null);
  const [dropInSlot, setDropInSlot] = useState(null);

  const selectedKey = dateKey(selectedDate);
  const scopeLocationId = selectedLocationId && selectedLocationId !== ALL_LOCATIONS
    ? String(selectedLocationId)
    : '';
  // The navbar branch wins; the page's own picker is for "All locations".
  const effectiveLocationId = scopeLocationId || branchFilter;

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = { from: selectedKey, to: selectedKey };
      if (effectiveLocationId) params.locationId = effectiveLocationId;
      const [sched, ser, cls, locs, team] = await Promise.all([
        getSchedule(params),
        canManage ? getSessionSeries(effectiveLocationId ? { locationId: effectiveLocationId } : undefined) : {},
        canManage ? getSessions({ limit: 200 }) : {},
        listLocations(),
        canManage && coachingEnabled
          ? getCoachTeam().catch(() => ({ data: { team: [] } }))
          : Promise.resolve({ data: { team: [] } }),
      ]);
      setSlots(sched.data?.slots || []);
      setCanSeeAttendance(Boolean(sched.data?.canSeeAttendance));
      setSeries(ser.data?.series || []);
      setSessions(cls.data?.sessions || []);
      setLocations(locs.data?.locations || []);
      const teamList = team.data?.team || team.data?.coaches || team.data || [];
      setCoaches((Array.isArray(teamList) ? teamList : []).filter((c) => ['Coach', 'Head Coach'].includes(c.role)));
    } catch {
      toast.error(t('Failed to load schedule'));
    } finally {
      setLoading(false);
    }
  }, [selectedKey, effectiveLocationId, t, coachingEnabled, canManage]);

  useLocationEffect(() => { load(); }, [load]);

  const daySlots = useMemo(
    () => [...slots].sort((a, b) => new Date(a.startAt) - new Date(b.startAt)),
    [slots],
  );

  if (!hasSessions) return <Navigate to="/management" replace />;

  const openCreate = () => {
    setEditSeries(null);
    setEditSlot(null);
    const defaultLoc = effectiveLocationId
      || locations[0]?._id
      || '';
    setForm({
      ...EMPTY_FORM,
      isRecurring: false,
      slotDate: selectedKey,
      dayOfWeek: String(selectedDate.getDay()),
      effectiveFrom: selectedKey,
      sessionId: sessions[0]?._id || '',
      locationId: String(defaultLoc),
      coachIds: coaches[0]?._id ? [String(coaches[0]._id)] : [],
      durationMinutes: String(sessions[0]?.defaultDurationMinutes || 60),
      capacity: String(sessions[0]?.defaultCapacity || 20),
    });
    setFormErrors({});
    setShowForm(true);
  };

  const openEditSeries = (row) => {
    setEditSlot(null);
    setEditSeries(row);
    setForm({
      ...EMPTY_FORM,
      isRecurring: true,
      sessionId: String(row.sessionId?._id || row.sessionId || ''),
      locationId: String(row.locationId?._id || row.locationId || ''),
      coachIds: (row.coachIds || []).map((c) => String(c._id || c)),
      guestCoachName: row.guestCoachName || '',
      dayOfWeek: String(row.dayOfWeek),
      startTimeLocal: row.startTimeLocal || '18:00',
      durationMinutes: String(row.durationMinutes || 60),
      capacity: String(row.capacity || 20),
      effectiveFrom: row.effectiveFrom ? format(new Date(row.effectiveFrom), 'yyyy-MM-dd') : EMPTY_FORM.effectiveFrom,
      effectiveUntil: row.effectiveUntil ? format(new Date(row.effectiveUntil), 'yyyy-MM-dd') : '',
    });
    setFormErrors({});
    setShowForm(true);
  };

  const openEditSlot = (slot) => {
    setEditSeries(null);
    setEditSlot(slot);
    const start = new Date(slot.startAt);
    const end = new Date(slot.endAt);
    const durationMins = Math.max(15, Math.round((end.getTime() - start.getTime()) / 60000) || 60);
    setForm({
      ...EMPTY_FORM,
      isRecurring: false,
      sessionId: String(slot.sessionId?._id || slot.sessionId || ''),
      locationId: String(slot.locationId?._id || slot.locationId || ''),
      coachIds: (slot.coachIds || []).map((c) => String(c._id || c)),
      guestCoachName: slot.guestCoachName || '',
      slotDate: format(start, 'yyyy-MM-dd'),
      dayOfWeek: String(start.getDay()),
      startTimeLocal: format(start, 'HH:mm'),
      durationMinutes: String(durationMins),
      capacity: String(slot.capacity || 20),
      effectiveFrom: format(start, 'yyyy-MM-dd'),
      effectiveUntil: '',
    });
    setFormErrors({});
    setShowForm(true);
  };

  const validateForm = (values) => {
    const e = {};
    if (!values.sessionId) e.sessionId = t('Session is required');
    if (!values.locationId) e.locationId = t('Branch is required');
    if (!(values.coachIds || []).length && !String(values.guestCoachName || '').trim()) {
      e.coachIds = t('Select at least one coach or enter a guest coach name');
    }
    if (!values.startTimeLocal) e.startTimeLocal = t('Start time is required');
    if ((editSlot || (!editSeries && !values.isRecurring)) && !values.slotDate) {
      e.slotDate = t('Date is required');
    }
    return e;
  };

  const saveForm = async () => {
    const errs = validateForm(form);
    if (Object.keys(errs).length) { setFormErrors(errs); return; }
    setSaving(true);
    try {
      if (editSlot) {
        await updateSessionSlot(editSlot._id, {
          sessionId: form.sessionId,
          locationId: form.locationId,
          coachIds: form.coachIds,
          guestCoachName: String(form.guestCoachName || '').trim(),
          slotDate: form.slotDate,
          startTimeLocal: form.startTimeLocal,
          durationMinutes: Number(form.durationMinutes) || 60,
          capacity: Number(form.capacity) || 20,
        });
        toast.success(t('Slot updated'));
      } else if (editSeries || form.isRecurring) {
        const payload = {
          sessionId: form.sessionId,
          locationId: form.locationId,
          coachIds: form.coachIds,
          guestCoachName: String(form.guestCoachName || '').trim(),
          dayOfWeek: Number(form.dayOfWeek),
          startTimeLocal: form.startTimeLocal,
          durationMinutes: Number(form.durationMinutes) || 60,
          capacity: Number(form.capacity) || 20,
          effectiveFrom: form.effectiveFrom,
          effectiveUntil: form.effectiveUntil || null,
        };
        if (editSeries) {
          await updateSessionSeries(editSeries._id, payload);
          toast.success(t('Recurring slot updated'));
        } else {
          await createSessionSeries(payload);
          toast.success(t('Recurring slot created'));
        }
      } else {
        await createSessionSlot({
          sessionId: form.sessionId,
          locationId: form.locationId,
          coachIds: form.coachIds,
          guestCoachName: String(form.guestCoachName || '').trim(),
          slotDate: form.slotDate,
          startTimeLocal: form.startTimeLocal,
          durationMinutes: Number(form.durationMinutes) || 60,
          capacity: Number(form.capacity) || 20,
        });
        toast.success(t('Slot created'));
      }
      setShowForm(false);
      setEditSlot(null);
      setEditSeries(null);
      load();
    } catch (err) {
      toast.error(err.response?.data?.message || t('Failed to save slot'));
    } finally {
      setSaving(false);
    }
  };

  const confirmDeleteSeries = async () => {
    setBusy(true);
    try {
      await deleteSessionSeries(deleteTarget._id);
      toast.success(t('Recurring slot removed'));
      setDeleteTarget(null);
      load();
    } catch (err) {
      toast.error(err.response?.data?.message || t('Failed to delete'));
    } finally {
      setBusy(false);
    }
  };

  const confirmDeleteSlot = async () => {
    setBusy(true);
    try {
      await cancelSessionSlot(deleteSlotTarget._id);
      toast.success(t('Slot deleted'));
      setDeleteSlotTarget(null);
      load();
    } catch (err) {
      toast.error(err.response?.data?.message || t('Failed to delete slot'));
    } finally {
      setBusy(false);
    }
  };

  const toggleCoach = (id, checked) => {
    const setIds = new Set(form.coachIds || []);
    if (checked) setIds.add(id);
    else setIds.delete(id);
    setForm({ ...form, coachIds: [...setIds] });
  };

  const isRecurringMode = Boolean(editSeries) || (!editSlot && form.isRecurring);
  const modalTitle = editSlot
    ? t('Edit slot')
    : editSeries
      ? t('Edit recurring slot')
      : (form.isRecurring ? t('New recurring slot') : t('New slot'));

  const dayLabel = format(selectedDate, 'EEEE d MMM yyyy', formatOptions);
  const showBranchSelect = !scopeLocationId && locations.length > 1;
  // Nothing to pick when the slot is already at the only branch.
  const atOnlyBranch = locations.length === 1 && form.locationId === String(locations[0]._id);

  const renderSlotsBadge = (slot) => {
    const { available, capacity } = slotCapacity(slot);
    const cls = available <= 0 ? 'danger' : available <= 3 ? 'warn' : '';
    return (
      <span className={`cs-badge ${cls}`.trim()}>
        {available}/{capacity}
      </span>
    );
  };

  const openAttendance = async (slot) => {
    setAttendanceSlot(slot);
    setAttendanceRows(Array.isArray(slot.attendees) ? slot.attendees : []);
    setAppBookings([]);
    setAttendanceLoading(true);
    if (hasFeature?.('mobile_app') && isBookingDesk && Number(slot.bookedCount) > 0) {
      getAppBookings({ slotId: slot._id })
        .then((res) => setAppBookings(res.data?.bookings || []))
        .catch(() => {});
    }
    try {
      const res = await getSessionSlot(slot._id);
      const detail = res.data?.slot;
      setAttendanceSlot(detail || slot);
      setAttendanceRows(detail?.attendance || detail?.attendees || []);
    } catch (err) {
      toast.error(err.response?.data?.message || t('Failed to load attendance'));
    } finally {
      setAttendanceLoading(false);
    }
  };

  const closeAttendance = () => {
    setAttendanceSlot(null);
    setAttendanceRows([]);
    setAppBookings([]);
    setAttendanceLoading(false);
  };

  const attendanceMethodLabel = (method) => {
    if (method === 'drop_in') return t('Drop-in');
    if (method === 'comp') return t('Comp');
    return t('Package');
  };

  const renderSlotActions = (slot) => (
    // Attendance has no button: clicking the row opens it.
    <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end', alignItems: 'center', flexWrap: 'nowrap' }}>
      {canCheckIn(slot) && (
        <Btn variant="success" size="xs" onClick={() => setCheckInSlotId(slot._id)}>{t('Check in')}</Btn>
      )}
      {canDropIn && (
        <Btn variant="blue" size="xs" onClick={() => setDropInSlot(slot)}>{t('Drop-in')}</Btn>
      )}
      {canManage && (
        <>
          <Btn variant="outline" size="xs" title={t('Edit')} onClick={() => openEditSlot(slot)}><Pencil size={14} /></Btn>
          <Btn variant="danger" size="xs" title={t('Delete')} onClick={() => setDeleteSlotTarget(slot)}><Trash2 size={14} /></Btn>
        </>
      )}
    </div>
  );

  return (
    <Layout>
      <PageHeader
        walkthrough="schedule-header"
        title={t('Scheduled sessions')}
        backTo={hasManagementAccess(user) ? '/management' : undefined}
        backLabel={t('Management')}
      >
        {canManage && (
          <span data-walkthrough="schedule-new">
            <Btn variant="blue" size="sm" onClick={openCreate}>{t('Schedule session')}</Btn>
          </span>
        )}
      </PageHeader>

      <div className="page-wrap" data-walkthrough="schedule-board" style={{ paddingTop: 16, paddingBottom: 32, display: 'flex', flexDirection: 'column', gap: 20 }}>
        <div className="cs-layout">
          <div className="cs-main">
            <div className="cs-header-row">
              <div>
                <p style={{ margin: 0, fontSize: 13, color: 'var(--t3)' }}>
                  {loading
                    ? t('Loading…')
                    : t('{n} sessions scheduled for {date}', { n: daySlots.length, date: dayLabel })}
                </p>
                <p className="cs-muted" style={{ marginTop: 2 }}>
                  {t('Timezone: {tz}', { tz: timezone || 'Africa/Cairo' })}
                </p>
              </div>
            </div>

            {loading ? (
              <div style={{ padding: 40, display: 'flex', justifyContent: 'center' }}><Spinner /></div>
            ) : daySlots.length === 0 ? (
              <div className="cs-empty">
                <strong>{t('No sessions scheduled')}</strong>
                {canManage && (
                  <>
                    <span>{t('Schedule a session to get started')}</span>
                    <div style={{ marginTop: 14 }}>
                      <Btn variant="blue" size="sm" onClick={openCreate}>{t('Schedule session')}</Btn>
                    </div>
                  </>
                )}
              </div>
            ) : (
              <>
                <div className="cs-table-wrap">
                  <table className="cs-table">
                    <thead>
                      <tr>
                        <th>{t('Session')}</th>
                        <th>{t('Slots')}</th>
                        <th>{t('Start')}</th>
                        <th>{t('End')}</th>
                        <th>{t('Coach')}</th>
                        <th>{t('Branch')}</th>
                        <th>{t('Booked')}</th>
                        <th aria-label={t('Actions')} />
                      </tr>
                    </thead>
                    <tbody>
                      {daySlots.map((slot) => {
                        const slots = slotCapacity(slot);
                        return (
                          <tr
                            key={slot._id}
                            style={canSeeAttendance ? { cursor: 'pointer' } : undefined}
                            onClick={canSeeAttendance ? () => openAttendance(slot) : undefined}
                          >
                            <td>
                              <div className="cs-session-name">{slot.sessionId?.name || t('Session')}</div>
                              {!slot.seriesId && <div className="cs-muted">{t('One-off')}</div>}
                            </td>
                            <td>{renderSlotsBadge(slot)}</td>
                            <td>{format(new Date(slot.startAt), 'HH:mm')}</td>
                            <td>{format(new Date(slot.endAt), 'HH:mm')}</td>
                            <td>{formatCoachLabel(slot.coachIds, slot.guestCoachName, ` ${t('(Guest)')}`)}</td>
                            <td>{slot.locationId?.name || '—'}</td>
                            <td>{slots.booked}</td>
                            <td
                              style={{ textAlign: 'end' }}
                              onClick={(e) => e.stopPropagation()}
                            >
                              {renderSlotActions(slot)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                <div className="cs-mobile-list">
                  {daySlots.map((slot) => {
                    const slots = slotCapacity(slot);
                    return (
                      <div
                        key={slot._id}
                        className="cs-mobile-card"
                        {...(canSeeAttendance && {
                          role: 'button',
                          tabIndex: 0,
                          onClick: () => openAttendance(slot),
                          onKeyDown: (e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              openAttendance(slot);
                            }
                          },
                        })}
                      >
                        <div className="cs-mobile-card-top">
                          <div>
                            <div className="cs-session-name">{slot.sessionId?.name || t('Session')}</div>
                            <div className="cs-muted">
                              {format(new Date(slot.startAt), 'HH:mm')}–{format(new Date(slot.endAt), 'HH:mm')}
                              {!slot.seriesId ? ` · ${t('One-off')}` : ''}
                            </div>
                          </div>
                          {renderSlotsBadge(slot)}
                        </div>
                        <div className="cs-muted">
                          {formatCoachLabel(slot.coachIds, slot.guestCoachName, ` ${t('(Guest)')}`)}
                        </div>
                        <div className="cs-muted">{slot.locationId?.name || '—'} · {t('Booked')}: {slots.booked}</div>
                        <div style={{ marginTop: 4 }} onClick={(e) => e.stopPropagation()}>
                          {renderSlotActions(slot)}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </div>

          <aside className="cs-sidebar">
            <div className="cs-calendar-card">
              <DayPicker
                mode="single"
                selected={selectedDate}
                onSelect={(day) => { if (day) setSelectedDate(startOfDay(day)); }}
                locale={lang === 'ar' ? dayPickerAr : undefined}
                dir={isRtl ? 'rtl' : 'ltr'}
                weekStartsOn={0}
              />
              <div className="cs-day-nav">
                <button
                  type="button"
                  data-active={isSameDay(selectedDate, today) ? 'true' : undefined}
                  onClick={() => setSelectedDate(today)}
                >
                  {t('Today')}
                </button>
                <button type="button" onClick={() => setSelectedDate(addDays(selectedDate, -1))}>
                  {t('Prev')}
                </button>
                <button type="button" onClick={() => setSelectedDate(addDays(selectedDate, 1))}>
                  {t('Next')}
                </button>
              </div>
            </div>

            {showBranchSelect && (
              <Card>
                <Select clearable
                  label={t('Branch')}
                  value={branchFilter}
                  onChange={(e) => setBranchFilter(e.target.value)}
                >
                  <option value="">{t('All branches')}</option>
                  {locations.map((l) => (
                    <option key={l._id} value={l._id}>{l.name}</option>
                  ))}
                </Select>
              </Card>
            )}
          </aside>
        </div>

        {canManage && <Card noPad>
          <div style={{ padding: '14px 16px 0' }}>
            <button
              type="button"
              className="cs-recurring-toggle"
              onClick={() => setShowRecurring((v) => !v)}
              aria-expanded={showRecurring}
            >
              <span>
                <span className="cs-recurring-title" style={{ fontSize: 14, fontWeight: 700, color: 'var(--t1)' }}>
                  {t('Recurring slots')}
                </span>
                <span style={{ display: 'block', fontSize: 12, color: 'var(--t3)', marginTop: 2 }}>
                  {t('Weekly rules that auto-fill the timetable')}
                </span>
              </span>
              {showRecurring ? <ChevronUp size={18} color="var(--t3)" /> : <ChevronDown size={18} color="var(--t3)" />}
            </button>
          </div>
          {showRecurring && (
            <Table headers={[t('Session'), t('Day'), t('Time'), t('Coach'), t('Branch'), t('Capacity'), '']} loading={loading} skeletonRows={3}>
              {!loading && series.length === 0 && (
                <tr>
                  <td colSpan={7}>
                    <EmptyState
                      icon={CalendarDays}
                      message={t('No recurring slots yet')}
                      sub={t('Turn on Repeat weekly when adding a slot')}
                    />
                  </td>
                </tr>
              )}
              {series.map((row) => (
                <tr key={row._id} style={{ borderBottom: '1px solid var(--border)' }}>
                  <td style={{ padding: '10px 14px', fontWeight: 600 }}>{row.sessionId?.name || '—'}</td>
                  <td style={{ padding: '10px 14px' }}>{t(DAYS.find((d) => d.value === row.dayOfWeek)?.dayKey || '—')}</td>
                  <td style={{ padding: '10px 14px' }}>{row.startTimeLocal} · {t('{n}m', { n: row.durationMinutes })}</td>
                  <td style={{ padding: '10px 14px' }}>{formatCoachLabel(row.coachIds, row.guestCoachName, ` ${t('(Guest)')}`)}</td>
                  <td style={{ padding: '10px 14px' }}>{row.locationId?.name || '—'}</td>
                  <td style={{ padding: '10px 14px' }}>{row.capacity}</td>
                  <td style={{ padding: '10px 14px' }}>
                    <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
                      <Btn variant="outline" size="xs" onClick={() => openEditSeries(row)}>{t('Edit')}</Btn>
                      <Btn variant="danger" size="xs" onClick={() => setDeleteTarget(row)}>{t('Delete')}</Btn>
                    </div>
                  </td>
                </tr>
              ))}
            </Table>
          )}
          {!showRecurring && <div style={{ height: 14 }} />}
        </Card>}
      </div>

      <Modal
        open={showForm}
        onClose={() => { setShowForm(false); setEditSlot(null); setEditSeries(null); }}
        title={modalTitle}
        size="md"
        footer={(
          <>
            <Btn variant="ghost" size="sm" onClick={() => { setShowForm(false); setEditSlot(null); setEditSeries(null); }} disabled={saving}>{t('Cancel')}</Btn>
            <Btn variant="blue" size="sm" onClick={saveForm} disabled={saving}>
              {saving ? <Spinner size="sm" /> : t('Save')}
            </Btn>
          </>
        )}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {editSlot?.seriesId && (
            <p style={{ margin: 0, fontSize: 12, color: 'var(--t3)', lineHeight: 1.4 }}>
              {t('Editing this occurrence only. Future weeks from the recurring rule stay unchanged.')}
            </p>
          )}
          {!editSeries && !editSlot && (
            <label style={{
              display: 'flex',
              gap: 10,
              alignItems: 'flex-start',
              padding: '10px 12px',
              border: '1px solid var(--border)',
              borderRadius: 10,
              background: form.isRecurring ? 'color-mix(in srgb, var(--navy) 6%, var(--card))' : 'var(--card)',
            }}
            >
              <input
                type="checkbox"
                checked={form.isRecurring}
                onChange={(e) => {
                  const checked = e.target.checked;
                  const next = { ...form, isRecurring: checked };
                  if (checked && form.slotDate) {
                    next.dayOfWeek = String(new Date(`${form.slotDate}T12:00:00`).getDay());
                    next.effectiveFrom = form.slotDate;
                  }
                  setForm(next);
                }}
                style={{ marginTop: 2 }}
              />
              <span>
                <span style={{ display: 'block', fontSize: 13, fontWeight: 700 }}>{t('Repeat weekly')}</span>
                <span style={{ display: 'block', fontSize: 12, color: 'var(--t3)', marginTop: 2 }}>
                  {t('Creates a recurring rule for this day and time. Leave off to add only this date.')}
                </span>
              </span>
            </label>
          )}

          <Select label={t('Session *')} value={form.sessionId} error={formErrors.sessionId} onChange={(e) => {
            const cls = sessions.find((c) => String(c._id) === e.target.value);
            setForm({
              ...form,
              sessionId: e.target.value,
              durationMinutes: String(cls?.defaultDurationMinutes || form.durationMinutes),
              capacity: String(cls?.defaultCapacity || form.capacity),
            });
          }}>
            <option value="">{t('Select session')}</option>
            {sessions.map((c) => <option key={c._id} value={c._id}>{c.name}</option>)}
          </Select>
          {!atOnlyBranch && (
            <Select label={t('Branch *')} value={form.locationId} error={formErrors.locationId} onChange={(e) => setForm({ ...form, locationId: e.target.value })}>
              <option value="">{t('Select branch')}</option>
              {locations.map((l) => <option key={l._id} value={l._id}>{l.name}</option>)}
            </Select>
          )}

          {!isRecurringMode ? (
            <DatePicker
              label={t('Date *')}
              value={form.slotDate}
              error={formErrors.slotDate}
              onChange={(e) => setForm({ ...form, slotDate: e.target.value })}
            />
          ) : (
            <>
              <Select label={t('Day of week *')} value={form.dayOfWeek} onChange={(e) => setForm({ ...form, dayOfWeek: e.target.value })}>
                {DAYS.map((d) => <option key={d.value} value={d.value}>{t(d.dayKey)}</option>)}
              </Select>
              <div className="grid-2">
                <DatePicker label={t('Effective from')} value={form.effectiveFrom} onChange={(e) => setForm({ ...form, effectiveFrom: e.target.value })} />
                <DatePicker label={t('Effective until (optional)')} value={form.effectiveUntil} allowClear onChange={(e) => setForm({ ...form, effectiveUntil: e.target.value })} />
              </div>
            </>
          )}

          <div className="grid-3">
            <Input label={t('Start time *')} type="time" value={form.startTimeLocal} error={formErrors.startTimeLocal} onChange={(e) => setForm({ ...form, startTimeLocal: e.target.value })} />
            <Input label={t('Duration (min)')} type="number" min="15" value={form.durationMinutes} onChange={(e) => setForm({ ...form, durationMinutes: e.target.value })} />
            <Input label={t('Capacity')} type="number" min="1" value={form.capacity} onChange={(e) => setForm({ ...form, capacity: e.target.value })} />
          </div>

          <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--t2)', marginTop: 4 }}>{t('Coaches')}</div>
          {formErrors.coachIds && <p style={{ fontSize: 12, color: 'var(--red)', margin: 0 }}>{formErrors.coachIds}</p>}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {coaches.length === 0 && (
              <p style={{ fontSize: 12, color: 'var(--t3)' }}>
                {t('No registered coaches found. Enter a guest coach name below, or add Coach staff first.')}
              </p>
            )}
            {coaches.map((c) => {
              const id = String(c._id);
              const checked = (form.coachIds || []).includes(id);
              return (
                <label key={id} style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '6px 8px', border: '1px solid var(--border)', borderRadius: 8 }}>
                  <input type="checkbox" checked={checked} onChange={(e) => toggleCoach(id, e.target.checked)} />
                  <span style={{ fontSize: 13, fontWeight: 600 }}>{c.name}</span>
                </label>
              );
            })}
          </div>
          <Input
            label={t('Guest coach name')}
            placeholder={t('Name for a coach not on the team')}
            value={form.guestCoachName}
            onChange={(e) => setForm({ ...form, guestCoachName: e.target.value })}
          />
        </div>
      </Modal>

      <Modal
        open={Boolean(attendanceSlot)}
        onClose={closeAttendance}
        title={t('Slot attendance')}
        size="md"
        footer={(
          <Btn variant="ghost" size="sm" onClick={closeAttendance}>{t('Close')}</Btn>
        )}
      >
        {attendanceSlot && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div>
              <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--t1)' }}>
                {attendanceSlot.sessionId?.name || t('Session')}
              </div>
              <div style={{ fontSize: 12, color: 'var(--t3)', marginTop: 4 }}>
                {format(new Date(attendanceSlot.startAt), 'EEEE d MMM yyyy · HH:mm', formatOptions)}
                {' · '}
                {attendanceSlot.locationId?.name || '—'}
                {' · '}
                {t('{count} attendees', { count: attendanceRows.length })}
              </div>
            </div>

            {appBookings.length > 0 && (
              <div style={{ border: '1px solid var(--border)', borderRadius: 10, padding: '10px 14px' }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--t2)', marginBottom: 6 }}>
                  {t('Booked, not checked in yet ({count})', { count: appBookings.length })}
                </div>
                {appBookings.map((b) => (
                  <div key={b.id} style={{ fontSize: 13, color: 'var(--t1)', display: 'flex', justifyContent: 'space-between', gap: 8, padding: '3px 0' }}>
                    <span>{b.member?.name || '—'}</span>
                    <span style={{ fontSize: 12, color: 'var(--t3)' }}>
                      {b.coveredBy === 'package' ? t('Their package') : b.paid ? t('Drop-in, paid') : t('Drop-in, pays at the gym')}
                    </span>
                  </div>
                ))}
              </div>
            )}

            {hasFeature?.('mobile_app') && (hasAccess(user, ['check_in', 'packages']) || user?.role === 'Head Coach') && attendanceSlot.status !== 'cancelled' && attendanceSlot._id && (
              <SlotWaitlistPanel slotId={attendanceSlot._id} onChanged={load} />
            )}

            {attendanceLoading ? (
              <div style={{ padding: 24, display: 'flex', justifyContent: 'center' }}><Spinner /></div>
            ) : attendanceRows.length === 0 ? (
              <EmptyState message={t('No attendance for this slot yet')} />
            ) : (
              <Table headers={[t('Attendee'), t('Type'), t('Package'), t('Checked in')]}>
                {attendanceRows.map((row, idx) => (
                  <tr key={`${row.memberId || row.memberName || 'guest'}-${idx}`} style={{ borderBottom: '1px solid var(--border)' }}>
                    <td style={{ padding: '10px 14px', fontSize: 13, fontWeight: 600, color: 'var(--t1)' }}>
                      {row.memberName || row.dropIn?.guestName || '—'}
                    </td>
                    <td style={{ padding: '10px 14px', fontSize: 12 }}>
                      <span style={{
                        fontSize: 11, fontWeight: 600, color: 'var(--t2)',
                        background: 'var(--bg)', border: '1px solid var(--border)',
                        padding: '2px 7px', borderRadius: 4, whiteSpace: 'nowrap',
                      }}>
                        {attendanceMethodLabel(row.method)}
                      </span>
                    </td>
                    <td style={{ padding: '10px 14px', fontSize: 12, color: 'var(--t2)' }}>
                      {row.method === 'package'
                        ? (row.packageName || '—')
                        : (row.method === 'drop_in' ? t('Drop-in') : '—')}
                    </td>
                    <td style={{ padding: '10px 14px', fontSize: 12, color: 'var(--t3)', whiteSpace: 'nowrap' }}>
                      {row.checkedInAt
                        ? format(new Date(row.checkedInAt), 'd MMM HH:mm', formatOptions)
                        : '—'}
                    </td>
                  </tr>
                ))}
              </Table>
            )}
          </div>
        )}
      </Modal>

      <SlotDropInModal
        slot={dropInSlot}
        open={Boolean(dropInSlot)}
        onClose={() => setDropInSlot(null)}
        onRecorded={load}
      />

      <ClassCheckInModal
        slotId={checkInSlotId}
        open={Boolean(checkInSlotId)}
        onClose={() => setCheckInSlotId(null)}
        onChanged={load}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={confirmDeleteSeries}
        loading={busy}
        title={t('Delete recurring slot?')}
        message={t('Future unlocked slots from this rule will be cancelled. Edited one-off slots stay.')}
      />
      <ConfirmDialog
        open={Boolean(deleteSlotTarget)}
        onClose={() => setDeleteSlotTarget(null)}
        onConfirm={confirmDeleteSlot}
        loading={busy}
        danger
        title={t('Delete this slot?')}
        message={deleteSlotTarget?.seriesId
          ? t('Only this occurrence is removed. The weekly rule stays.')
          : t('This slot will be removed from the schedule.')}
        confirmLabel={t('Delete')}
      />
    </Layout>
  );
}
