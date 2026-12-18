import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import { format, addDays } from 'date-fns';
import usePageTitle from '../../hooks/usePageTitle';
import useLocationEffect from '../../hooks/useLocationEffect';
import useDebounce from '../../hooks/useDebounce';
import Layout from '../../components/Layout';
import {
  PageHeader, Card, CardHeader, Btn, Spinner, Input, Select, Table, EmptyState,
} from '../../components/ui';
import {
  getDropInPricing, recordOpenGymDropIn, recordSessionDropIn, listDropIns,
  getSchedule, searchMembersQuick, listLocations,
} from '../../api/endpoints';
import { useAuth } from '../../context/AuthContext';
import { useTenant } from '../../context/TenantContext';
import { useLocationScope } from '../../context/LocationContext';
import { hasAccess } from '../../lib/access';
import { useI18n } from '../../i18n/useI18n';
import { Ticket } from 'lucide-react';

const EMPTY_GUEST = { guestName: '', guestPhone: '', paymentMethod: 'cash', note: '', amount: '' };

export default function DropIns() {
  const { t } = useI18n();
  const { user } = useAuth();
  const {
    hasSessions, allowsOpenGymDropIns, allowsSessionDropIns, currency,
  } = useTenant();
  // Session drop-ins need the schedule, which the API only serves to gym types with
  // sessions. Open-gym-only gyms still record day-use drop-ins here.
  const canSessionDropIn = Boolean(allowsSessionDropIns && hasSessions);
  const canOpenGymDropIn = Boolean(allowsOpenGymDropIns);
  const canUseDropIns = canSessionDropIn || canOpenGymDropIn;
  const { selectedLocationId, selectedLocation } = useLocationScope();
  usePageTitle(t('Drop-ins'));
  const showManagementBack = hasAccess(user, 'management');
  const backTo = showManagementBack ? '/management' : '/checkin';
  const backLabel = showManagementBack ? t('Management') : t('Check In');

  const [tab, setTab] = useState(canOpenGymDropIn ? 'open_gym' : 'session');
  const [pricing, setPricing] = useState(null);
  const [locations, setLocations] = useState([]);
  const [slots, setSlots] = useState([]);
  const [recent, setRecent] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const [branchId, setBranchId] = useState('');
  const [slotId, setSlotId] = useState('');
  const [mode, setMode] = useState('guest'); // guest | member
  const [guestForm, setGuestForm] = useState(EMPTY_GUEST);
  const [memberQuery, setMemberQuery] = useState('');
  const [memberResults, setMemberResults] = useState([]);
  const [member, setMember] = useState(null);

  const debouncedMember = useDebounce(memberQuery, 300);

  // A slot picked for the previous branch is no longer listed. Keep this above the
  // App inbox preset below, which must win when the page opens.
  useLocationEffect(() => { setSlotId(''); }, []);

  // Opened from the App inbox ("Take drop-in payment" for a class booked in the
  // member app): pre-select the class and the person, whose booking then closes.
  const [searchParams] = useSearchParams();
  useEffect(() => {
    const presetMember = searchParams.get('memberId');
    if (searchParams.get('tab') === 'session' && canSessionDropIn) setTab('session');
    if (searchParams.get('slotId')) setSlotId(searchParams.get('slotId'));
    if (presetMember) {
      setMode('member');
      setMember({ _id: presetMember, name: searchParams.get('memberName') || '' });
    }
    // Read once when the page opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const load = useCallback(async () => {
    if (!canUseDropIns) return;
    setLoading(true);
    try {
      const from = format(new Date(), 'yyyy-MM-dd');
      const to = format(addDays(new Date(), 1), 'yyyy-MM-dd');
      const [priceRes, locRes, schedRes, listRes] = await Promise.all([
        getDropInPricing(),
        listLocations(),
        canSessionDropIn ? getSchedule({ from, to }) : Promise.resolve({ data: { slots: [] } }),
        listDropIns({ limit: 30 }),
      ]);
      setPricing(priceRes.data || null);
      setLocations(locRes.data?.locations || []);
      setSlots((schedRes.data?.slots || []).filter((s) => s.status !== 'cancelled'));
      setRecent(listRes.data?.dropIns || []);
    } catch {
      toast.error(t('Failed to load drop-ins'));
    } finally {
      setLoading(false);
    }
  }, [t, canUseDropIns, canSessionDropIn]);

  useLocationEffect(() => { load(); }, [load]);

  useEffect(() => {
    if (selectedLocation && selectedLocationId && selectedLocationId !== 'all') {
      setBranchId(String(selectedLocationId));
    } else if (!branchId && locations[0]?._id) {
      setBranchId(String(locations[0]._id));
    }
  }, [selectedLocation, selectedLocationId, locations, branchId]);

  useEffect(() => {
    const q = debouncedMember.trim();
    if (q.length < 2) {
      setMemberResults([]);
      return undefined;
    }
    const controller = new AbortController();
    // Guest mode looks up existing guest records so the drop-in is credited
    // to that guest's assigned sales rep; member mode searches everyone.
    searchMembersQuick(q, { signal: controller.signal, status: mode === 'guest' ? 'guest' : undefined })
      .then((res) => setMemberResults((res.data?.members ?? []).slice(0, 8)))
      .catch(() => {});
    return () => controller.abort();
  }, [debouncedMember, mode]);

  const openGymResolved = useMemo(() => {
    if (!pricing || !branchId) return null;
    const row = (pricing.openGym || []).find((r) => String(r.locationId) === String(branchId));
    if (row) return row;
    return {
      resolvedPrice: pricing.defaults?.defaultOpenGymDropInPrice || 0,
      source: 'default',
    };
  }, [pricing, branchId]);

  const selectedSlot = useMemo(
    () => slots.find((s) => String(s._id) === String(slotId)) || null,
    [slots, slotId],
  );

  const sessionResolved = useMemo(() => {
    if (!pricing || !selectedSlot) return null;
    const sessionId = selectedSlot.sessionId?._id || selectedSlot.sessionId;
    const row = (pricing.sessions || []).find((r) => String(r.sessionId) === String(sessionId));
    if (row) return row;
    return {
      resolvedPrice: pricing.defaults?.defaultSessionDropInPrice || 0,
      source: 'default',
      allowDropIn: true,
    };
  }, [pricing, selectedSlot]);

  if (!canUseDropIns) return <Navigate to="/management" replace />;

  const resetPerson = () => {
    setGuestForm(EMPTY_GUEST);
    setMember(null);
    setMemberQuery('');
    setMemberResults([]);
  };

  // New walk-ins get a guest record; tell staff where to find it.
  const announceGuest = (data) => {
    if (data?.guestCreated && data.member) {
      toast.success(t('Guest record created for {name}', { name: data.member.name }));
    } else if (data?.linkedExisting && data.member) {
      toast(t('Phone matched {name} — drop-in added to their profile', { name: data.member.name }));
    }
  };

  const submitOpenGym = async () => {
    if (!branchId) {
      toast.error(t('Select a branch'));
      return;
    }
    if (mode === 'guest' && !member && !guestForm.guestName.trim()) {
      toast.error(t('Guest name is required'));
      return;
    }
    if (mode === 'guest' && !member && !guestForm.guestPhone.trim()) {
      toast.error(t('Guest phone number is required'));
      return;
    }
    if (mode === 'member' && !member) {
      toast.error(t('Select a member'));
      return;
    }
    setBusy(true);
    try {
      const payload = {
        locationId: branchId,
        paymentMethod: guestForm.paymentMethod,
        note: guestForm.note,
      };
      if (guestForm.amount !== '') payload.amount = Number(guestForm.amount);
      if (member) payload.memberId = member._id;
      else {
        payload.guestName = guestForm.guestName.trim();
        payload.guestPhone = guestForm.guestPhone.trim();
      }

      const res = await recordOpenGymDropIn(payload);
      toast.success(t('Open gym drop-in recorded'));
      announceGuest(res.data);
      resetPerson();
      load();
    } catch (err) {
      toast.error(err.response?.data?.message || t('Failed to record drop-in'));
    } finally {
      setBusy(false);
    }
  };

  const submitSession = async () => {
    if (!slotId) {
      toast.error(t('Select a session slot'));
      return;
    }
    if (sessionResolved?.allowDropIn === false) {
      toast.error(t('Drop-in is disabled for this session'));
      return;
    }
    if (mode === 'guest' && !member && !guestForm.guestName.trim()) {
      toast.error(t('Guest name is required'));
      return;
    }
    if (mode === 'guest' && !member && !guestForm.guestPhone.trim()) {
      toast.error(t('Guest phone number is required'));
      return;
    }
    if (mode === 'member' && !member) {
      toast.error(t('Select a member'));
      return;
    }
    setBusy(true);
    try {
      const payload = {
        slotId,
        paymentMethod: guestForm.paymentMethod,
        note: guestForm.note,
      };
      if (guestForm.amount !== '') payload.amount = Number(guestForm.amount);
      if (member) payload.memberId = member._id;
      else {
        payload.guestName = guestForm.guestName.trim();
        payload.guestPhone = guestForm.guestPhone.trim();
      }

      const res = await recordSessionDropIn(payload);
      toast.success(res.data?.checkedIn === false
        ? t('Payment recorded. The place is secured; check them in from the class when check-in opens.')
        : t('Session drop-in recorded'));
      announceGuest(res.data);
      resetPerson();
      load();
    } catch (err) {
      toast.error(err.response?.data?.message || t('Failed to record drop-in'));
    } finally {
      setBusy(false);
    }
  };

  const listPrice = tab === 'open_gym'
    ? (openGymResolved?.resolvedPrice ?? 0)
    : (sessionResolved?.resolvedPrice ?? 0);

  return (
    <Layout>
      <PageHeader
        walkthrough="dropins-header"
        title={t('Drop-ins')}
        backTo={backTo}
        backLabel={backLabel}
      />
      <div className="page-wrap" style={{ paddingTop: 20, paddingBottom: 32, display: 'flex', flexDirection: 'column', gap: 20 }}>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {canOpenGymDropIn && (
            <Btn variant={tab === 'open_gym' ? 'blue' : 'outline'} size="sm" onClick={() => setTab('open_gym')}>
              {t('Open gym / day-use')}
            </Btn>
          )}
          {canSessionDropIn && (
            <Btn variant={tab === 'session' ? 'blue' : 'outline'} size="sm" onClick={() => setTab('session')}>
              {t('Session drop-in')}
            </Btn>
          )}
        </div>

        <div data-walkthrough="dropins-form">
        <Card>
          <CardHeader
            title={tab === 'open_gym' ? t('Record open gym drop-in') : t('Record session drop-in')}
            sub={t('Guest or member. Price uses session/branch override or the gym default.')}
          />
          {loading ? (
            <div style={{ padding: 20 }}><Spinner /></div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12, paddingTop: 8 }}>
              {tab === 'open_gym' ? (
                locations.length !== 1 && (
                  <Select label={t('Branch *')} value={branchId} onChange={(e) => setBranchId(e.target.value)}>
                    <option value="">{t('Select branch')}</option>
                    {locations.map((l) => <option key={l._id} value={l._id}>{l.name}</option>)}
                  </Select>
                )
              ) : (
                <Select label={t('Slot *')} value={slotId} onChange={(e) => setSlotId(e.target.value)}>
                  <option value="">{t('Select today / tomorrow slot')}</option>
                  {slots.map((s) => (
                    <option key={s._id} value={s._id}>
                      {format(new Date(s.startAt), 'EEE HH:mm')} · {s.sessionId?.name || t('Session')} · {s.locationId?.name || ''}
                    </option>
                  ))}
                </Select>
              )}

              <div style={{
                padding: '10px 12px', borderRadius: 8, background: 'color-mix(in srgb, var(--navy) 6%, var(--card))',
                fontSize: 13, fontWeight: 600,
              }}>
                {t('Price')}: {listPrice} {currency}
                <span style={{ color: 'var(--t4)', fontWeight: 500, marginInlineStart: 8 }}>
                  ({t(tab === 'open_gym' ? (openGymResolved?.source || 'default') : (sessionResolved?.source || 'default'))})
                </span>
              </div>

              <div style={{ display: 'flex', gap: 8 }}>
                <Btn variant={mode === 'guest' ? 'blue' : 'outline'} size="xs" onClick={() => { setMode('guest'); resetPerson(); }}>
                  {t('Guest')}
                </Btn>
                <Btn variant={mode === 'member' ? 'blue' : 'outline'} size="xs" onClick={() => { setMode('member'); resetPerson(); }}>
                  {t('Member')}
                </Btn>
              </div>

              {mode === 'guest' ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <Input
                    label={t('Guest name *')}
                    value={guestForm.guestName}
                    onChange={(e) => {
                      setGuestForm({ ...guestForm, guestName: e.target.value });
                      setMemberQuery(e.target.value);
                      setMember(null);
                    }}
                    placeholder={t('Walk-in guest name')}
                  />
                  {!member && (
                    <Input
                      label={t('Phone number *')}
                      type="tel"
                      value={guestForm.guestPhone}
                      onChange={(e) => {
                        setGuestForm({ ...guestForm, guestPhone: e.target.value });
                        if (e.target.value.trim().length >= 4) setMemberQuery(e.target.value);
                      }}
                      placeholder={t('Guest phone')}
                      hint={t('A guest record is created so you can open their profile, add packages or more drop-ins later.')}
                    />
                  )}
                  {member ? (
                    <div style={{ fontSize: 13, fontWeight: 600 }}>
                      {t('Linked guest')}: {member.name}
                      {member.assignedSales?.name && (
                        <span style={{ color: 'var(--t3)', fontWeight: 500, marginInlineStart: 8 }}>
                          {t('Credited to {name}', { name: member.assignedSales.name })}
                        </span>
                      )}
                      <Btn variant="ghost" size="xs" style={{ marginInlineStart: 8 }} onClick={() => setMember(null)}>{t('Clear')}</Btn>
                    </div>
                  ) : (
                    <>
                      {memberResults.length > 0 && (
                        <div style={{ fontSize: 12, color: 'var(--t3)' }}>
                          {t('Existing guest? Pick them so the drop-in counts toward the target of their sales rep.')}
                        </div>
                      )}
                      {memberResults.map((m) => (
                        <button
                          key={m._id}
                          type="button"
                          onClick={() => { setMember(m); setGuestForm({ ...guestForm, guestName: m.name || '', guestPhone: '' }); setMemberResults([]); }}
                          style={{
                            textAlign: 'start', padding: '8px 10px', borderRadius: 8,
                            border: '1px solid var(--border)', background: 'var(--card)', cursor: 'pointer',
                            fontSize: 13,
                          }}
                        >
                          <strong>{m.name}</strong>
                          <span style={{ color: 'var(--t3)', marginInlineStart: 8 }}>{m.systemId || m.phones || ''}</span>
                        </button>
                      ))}
                    </>
                  )}
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <Input
                    label={t('Search member')}
                    value={memberQuery}
                    onChange={(e) => { setMemberQuery(e.target.value); setMember(null); }}
                    placeholder={t('Name, phone, or ID')}
                  />
                  {member && (
                    <div style={{ fontSize: 13, fontWeight: 600 }}>
                      {t('Selected')}: {member.name}
                      <Btn variant="ghost" size="xs" style={{ marginInlineStart: 8 }} onClick={() => setMember(null)}>{t('Clear')}</Btn>
                    </div>
                  )}
                  {!member && memberResults.map((m) => (
                    <button
                      key={m._id}
                      type="button"
                      onClick={() => { setMember(m); setMemberQuery(m.name || ''); setMemberResults([]); }}
                      style={{
                        textAlign: 'start', padding: '8px 10px', borderRadius: 8,
                        border: '1px solid var(--border)', background: 'var(--card)', cursor: 'pointer',
                        fontSize: 13,
                      }}
                    >
                      <strong>{m.name}</strong>
                      <span style={{ color: 'var(--t3)', marginInlineStart: 8 }}>{m.systemId || m.phones || ''}</span>
                    </button>
                  ))}
                </div>
              )}

              <div className="grid-2">
                <Select
                  label={t('Payment')}
                  value={guestForm.paymentMethod}
                  onChange={(e) => setGuestForm({ ...guestForm, paymentMethod: e.target.value })}
                >
                  <option value="cash">{t('Cash')}</option>
                  <option value="card">{t('Card')}</option>
                  <option value="wallet">{t('Wallet')}</option>
                </Select>
                <Input
                  label={t('Amount override ({currency})', { currency })}
                  type="number"
                  min="0"
                  value={guestForm.amount}
                  placeholder={String(listPrice)}
                  onChange={(e) => setGuestForm({ ...guestForm, amount: e.target.value })}
                />
              </div>
              <Input
                label={t('Note')}
                value={guestForm.note}
                onChange={(e) => setGuestForm({ ...guestForm, note: e.target.value })}
              />

              <div>
                <Btn
                  variant="blue"
                  size="sm"
                  disabled={busy || (tab === 'session' && sessionResolved?.allowDropIn === false)}
                  onClick={tab === 'open_gym' ? submitOpenGym : submitSession}
                >
                  {busy ? <Spinner size="sm" /> : t('Record drop-in')}
                </Btn>
              </div>
            </div>
          )}
        </Card>
        </div>

        <div data-walkthrough="dropins-board">
        <Card noPad>
          <CardHeader title={t('Recent drop-ins')} />
          <Table headers={[t('When'), t('Type'), t('Person'), t('Branch / Session'), t('Amount'), t('Pay')]} loading={loading} skeletonRows={4}>
            {!loading && recent.length === 0 && (
              <tr>
                <td colSpan={6}>
                  <EmptyState icon={Ticket} message={t('No drop-ins yet')} sub={t('Record an open gym or session drop-in above')} />
                </td>
              </tr>
            )}
            {recent.map((row) => (
              <tr key={row._id} style={{ borderBottom: '1px solid var(--border)' }}>
                <td style={{ padding: '10px 14px', fontSize: 12 }}>
                  {row.createdAt ? format(new Date(row.createdAt), 'd MMM HH:mm') : '—'}
                </td>
                <td style={{ padding: '10px 14px', fontSize: 12 }}>
                  {row.kind === 'session' ? t('Session') : t('Open gym')}
                </td>
                <td style={{ padding: '10px 14px', fontWeight: 600, fontSize: 13 }}>
                  {row.memberId ? (
                    <Link to={`/members/${row.memberId}`} style={{ color: 'var(--blue)', textDecoration: 'none' }}>
                      {row.memberName || row.guestName || t('Open profile')}
                    </Link>
                  ) : (row.memberName || row.guestName || '—')}
                </td>
                <td style={{ padding: '10px 14px', fontSize: 12, color: 'var(--t3)' }}>
                  {row.kind === 'session'
                    ? (row.sessionId?.name || '—')
                    : (row.locationId?.name || '—')}
                </td>
                <td style={{ padding: '10px 14px', fontSize: 13 }}>{row.amount} {currency}</td>
                <td style={{ padding: '10px 14px', fontSize: 12, textTransform: 'capitalize' }}>{row.paymentMethod || '—'}</td>
              </tr>
            ))}
          </Table>
        </Card>
        </div>
      </div>
    </Layout>
  );
}
