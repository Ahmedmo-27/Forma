import { useCallback, useEffect, useMemo, useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import { addDays, format, startOfDay } from 'date-fns';
import { ar as arLocale } from 'date-fns/locale';
import { CalendarCheck, Clock, Dumbbell, MapPin, Users } from 'lucide-react';
import Layout from '../../components/Layout';
import usePageTitle from '../../hooks/usePageTitle';
import { PageHeader, Card, Btn, Spinner, EmptyState, FilterTabs } from '../../components/ui';
import ClassCheckInModal from '../../components/ClassCheckInModal';
import { classCheckInReason } from '../../lib/classCheckInReason';
import { getMyClasses } from '../../api/endpoints';
import { getPtSlots } from '../../api/ptBooking';
import { useAuth } from '../../context/AuthContext';
import { useTenant } from '../../context/TenantContext';
import { useLocationScope, ALL_LOCATIONS } from '../../context/LocationContext';
import { useI18n } from '../../i18n/useI18n';

const REFRESH_MS = 60 * 1000;

function hhmm(value) {
  return value ? format(new Date(value), 'HH:mm') : '—';
}

/**
 * A coach's classes for the day. The class running now (or about to start)
 * comes first with its check-in button; the coach checks members in from there.
 * Booked 1:1 PT times sit between the classes by start time (shown only: they never join the class schedule;
 * the coach manages them on PT times).
 */
export default function CoachClasses() {
  const { t, lang } = useI18n();
  const { user } = useAuth();
  usePageTitle(t('My Sessions'));
  const { hasSessions, hasFeature } = useTenant();
  const navigate = useNavigate();
  const { showSwitcher, selectedLocationId } = useLocationScope();
  // Staff locked to one branch have no switcher; they still see classes they teach elsewhere.
  const branchId = showSwitcher && selectedLocationId !== ALL_LOCATIONS ? selectedLocationId : '';
  const isHeadCoach = user?.role === 'Head Coach';

  const today = startOfDay(new Date());
  const [day, setDay] = useState(today);
  const [scope, setScope] = useState('mine');
  const [classes, setClasses] = useState([]);
  const [ptSlots, setPtSlots] = useState([]);
  // The coach's own PT times; "All classes" lists every coach's classes, PT stays per coach.
  const showPt = hasFeature('pt_tracking') && scope === 'mine';
  const [loading, setLoading] = useState(true);
  const [openSlotId, setOpenSlotId] = useState(null);

  const dayKey = format(day, 'yyyy-MM-dd');

  const load = useCallback(async ({ quiet = false } = {}) => {
    if (!quiet) setLoading(true);
    try {
      const params = { date: dayKey };
      if (isHeadCoach && scope === 'all') params.scope = 'all';
      if (branchId) params.locationId = branchId;
      const [res, pt] = await Promise.all([
        getMyClasses(params),
        // No PT access or none booked: the day still shows its classes.
        showPt ? getPtSlots({ from: dayKey, days: 1 }).catch(() => null) : null,
      ]);
      setClasses(res.data?.classes || []);
      setPtSlots((pt?.data?.slots || []).filter((slot) => slot.bookings.length && (!branchId || !slot.locationId || slot.locationId === branchId)));
    } catch (err) {
      if (!quiet) toast.error(err.response?.data?.message || t('Failed to load classes'));
    } finally {
      if (!quiet) setLoading(false);
    }
  }, [dayKey, isHeadCoach, scope, branchId, showPt, t]);

  useEffect(() => { load(); }, [load]);

  // Keep "now" and the check-in window current while the page stays open.
  useEffect(() => {
    const timer = setInterval(() => load({ quiet: true }), REFRESH_MS);
    return () => clearInterval(timer);
  }, [load]);

  const current = useMemo(
    () => classes.find((c) => c.isNow) || classes.find((c) => c.checkIn?.open) || null,
    [classes],
  );
  // Other classes and booked PT times, by start time.
  const others = [
    ...classes.filter((c) => c !== current).map((cls) => ({ key: cls._id, startAt: cls.startAt, cls })),
    ...ptSlots.map((slot) => ({ key: `pt-${slot.id}`, startAt: slot.startAt, slot })),
  ].sort((a, b) => new Date(a.startAt) - new Date(b.startAt));
  const isToday = dayKey === format(today, 'yyyy-MM-dd');

  if (!hasSessions) return <Navigate to="/coach/dashboard" replace />;

  const renderClass = (cls, highlight = false) => {
    const capacity = Number(cls.capacity) || 0;
    const seats = (cls.checkedInCount || 0) + (cls.bookedCount || 0);
    const coaches = (cls.coaches || []).map((c) => c.name).filter(Boolean).join(', ');
    return (
      <Card
        key={cls._id}
        style={highlight ? { border: '1px solid var(--green-bd)', boxShadow: '0 0 0 3px color-mix(in srgb, var(--green) 12%, transparent)' } : {}}
      >
        <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
          <div style={{ flex: 1, minWidth: 200 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ fontSize: 15, fontWeight: 700, color: 'var(--t1)' }}>{cls.session?.name || t('Session')}</span>
              {cls.isNow && (
                <span style={{
                  fontSize: 11, fontWeight: 700, color: 'var(--green)', background: 'var(--green-bg)',
                  border: '1px solid var(--green-bd)', borderRadius: 6, padding: '1px 7px',
                }}
                >
                  {t('Now')}
                </span>
              )}
            </div>
            <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', fontSize: 12, color: 'var(--t3)', marginTop: 6 }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <Clock size={13} />{hhmm(cls.startAt)}–{hhmm(cls.endAt)}
              </span>
              {cls.location?.name && (
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  <MapPin size={13} />{cls.location.name}
                </span>
              )}
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <Users size={13} />
                {t('{in} in · {seats}/{capacity} seats', { in: cls.checkedInCount || 0, seats, capacity })}
              </span>
              {scope === 'all' && coaches && <span>{coaches}</span>}
            </div>
            {!cls.checkIn?.open && (
              <div style={{ fontSize: 12, color: 'var(--t3)', marginTop: 6 }}>
                {classCheckInReason(t, cls.checkIn?.code, cls.checkIn?.message)}
                {cls.checkIn?.code === 'CLASS_CHECKIN_NOT_OPEN' && cls.checkIn?.opensAt
                  ? ` · ${t('Opens at {time}', { time: hhmm(cls.checkIn.opensAt) })}`
                  : ''}
              </div>
            )}
          </div>
          <Btn
            variant={cls.checkIn?.open ? 'success' : 'outline'}
            size="sm"
            onClick={() => setOpenSlotId(cls._id)}
          >
            {cls.checkIn?.open ? t('Check in members') : t('View roster')}
          </Btn>
        </div>
      </Card>
    );
  };

  const ptStatus = { booked: t('Booked'), attended: t('Checked in'), used: t('Session used') };
  const renderPt = (slot) => (
    <Card key={`pt-${slot.id}`}>
      <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
        <div style={{ flex: 1, minWidth: 200 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Dumbbell size={15} aria-hidden style={{ color: 'var(--t3)' }} />
            <span style={{ fontSize: 15, fontWeight: 700, color: 'var(--t1)' }}>{t('Personal training')}</span>
          </div>
          <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', fontSize: 12, color: 'var(--t3)', marginTop: 6 }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <Clock size={13} />{hhmm(slot.startAt)}–{hhmm(slot.endAt)}
            </span>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 2, marginTop: 6, fontSize: 13, color: 'var(--t2)' }}>
            {slot.bookings.map((b) => (
              <span key={b.id}>{b.name} · <span style={{ color: 'var(--t3)' }}>{ptStatus[b.status] || b.status}</span></span>
            ))}
          </div>
        </div>
        <Btn variant="outline" size="sm" onClick={() => navigate('/coach/pt-times')}>{t('PT times')}</Btn>
      </div>
    </Card>
  );

  return (
    <Layout>
      <PageHeader title={t('My Sessions')}>
        <div style={{ display: 'flex', gap: 6 }}>
          <Btn variant="outline" size="sm" onClick={() => setDay(addDays(day, -1))}>{t('Prev')}</Btn>
          <Btn variant={isToday ? 'blue' : 'outline'} size="sm" onClick={() => setDay(today)}>{t('Today')}</Btn>
          <Btn variant="outline" size="sm" onClick={() => setDay(addDays(day, 1))}>{t('Next')}</Btn>
        </div>
      </PageHeader>

      <div className="page-wrap" style={{ paddingTop: 16, paddingBottom: 32, display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <div style={{ fontSize: 13, color: 'var(--t3)' }}>{format(day, 'EEEE d MMM yyyy', lang === 'ar' ? { locale: arLocale } : undefined)}</div>
          {isHeadCoach && (
            <FilterTabs
              options={[{ value: 'mine', label: t('My classes') }, { value: 'all', label: t('All classes') }]}
              active={scope}
              onChange={setScope}
            />
          )}
        </div>

        {loading ? (
          <div style={{ padding: 40, display: 'flex', justifyContent: 'center' }}><Spinner /></div>
        ) : classes.length === 0 && ptSlots.length === 0 ? (
          <Card>
            <EmptyState
              icon={CalendarCheck}
              message={t('No classes on this day')}
              sub={t('Classes you are assigned to on the schedule show up here')}
            />
          </Card>
        ) : (
          <>
            {current && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--t2)' }}>{t('Current class')}</div>
                {renderClass(current, true)}
              </div>
            )}
            {others.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {current && <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--t2)' }}>{t('Other classes')}</div>}
                {others.map((item) => (item.slot ? renderPt(item.slot) : renderClass(item.cls)))}
              </div>
            )}
          </>
        )}
      </div>

      <ClassCheckInModal
        slotId={openSlotId}
        open={Boolean(openSlotId)}
        onClose={() => setOpenSlotId(null)}
        onChanged={() => load({ quiet: true })}
      />
    </Layout>
  );
}
