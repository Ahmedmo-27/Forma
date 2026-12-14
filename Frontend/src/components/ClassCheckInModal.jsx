import { useCallback, useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { format } from 'date-fns';
import QRCode from 'qrcode';
import { Camera, CheckCircle2, QrCode, ScanLine, Users } from 'lucide-react';
import { Modal, Btn, Spinner, Input, Alert, Avatar, EmptyState } from './ui';
import CheckInRecordModal from './CheckInRecordModal';
import QrCheckInCamera from './QrCheckInCamera';
import { getSlotRoster, lookupSlotMembers, checkInToSlot, getSlotQr } from '../api/endpoints';
import { classQrUrl } from '../lib/classQr';
import { useI18n } from '../i18n/useI18n';
import { parseScannedIdentifier } from '../lib/scannerParser';
import { classCheckInReason } from '../lib/classCheckInReason';

const SEARCH_DEBOUNCE_MS = 300;
const SEARCH_INPUT_ID = 'class-checkin-search';
// The code lives 90s on the server; refresh well before that.
const CLASS_QR_REFRESH_MS = 60 * 1000;

/** This class's QR for members to scan; a fresh signed code every minute. */
function ClassQrPanel({ slotId }) {
  const { t } = useI18n();
  const [image, setImage] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    const refresh = async () => {
      try {
        const res = await getSlotQr(slotId);
        const url = await QRCode.toDataURL(classQrUrl(res.data.token), { margin: 1, width: 360 });
        if (alive) { setImage(url); setError(''); }
      } catch (err) {
        if (alive) setError(err.response?.data?.message || t('Could not make the class QR'));
      }
    };
    refresh();
    const timer = setInterval(refresh, CLASS_QR_REFRESH_MS);
    return () => { alive = false; clearInterval(timer); };
  }, [slotId, t]);

  return (
    <div style={{ textAlign: 'center', padding: 12, border: '1px solid var(--border)', borderRadius: 12 }}>
      {error ? <Alert type="error">{error}</Alert> : image
        ? <img src={image} alt={t('Class check-in QR')} style={{ width: 260, maxWidth: '100%', height: 'auto' }} />
        : <div style={{ padding: 32, display: 'flex', justifyContent: 'center' }}><Spinner /></div>}
      <div style={{ fontSize: 12, color: 'var(--t3)', marginTop: 6 }}>
        {t('Members scan this with the app or their phone camera. Each scan uses one session from a package that includes this class. The code changes every minute.')}
      </div>
    </div>
  );
}

function hhmm(value) {
  return value ? format(new Date(value), 'HH:mm') : '—';
}

function memberLabel(member) {
  if (member?.memberId != null) return `M${member.memberId}`;
  if (member?.systemId != null) return `S${member.systemId}`;
  return '';
}

function EligibilityLine({ eligibility }) {
  const { t } = useI18n();
  if (!eligibility) return null;
  if (eligibility.ok) {
    const parts = [eligibility.packageName || t('Package')];
    if (eligibility.creditsLeft != null) parts.push(t('{count} session credits left', { count: eligibility.creditsLeft }));
    return (
      <div style={{ fontSize: 12, color: 'var(--green)', marginTop: 2 }}>
        {parts.join(' · ')}
        {eligibility.willEndFreeze && (
          <span style={{ color: 'var(--amber)' }}>{' · '}{t('Freeze ends on check-in')}</span>
        )}
      </div>
    );
  }
  return (
    <div style={{ fontSize: 12, color: 'var(--red)', marginTop: 2 }}>
      {classCheckInReason(t, eligibility.code, eligibility.message)}
    </div>
  );
}

function MemberRow({ member, eligibility, extra, canCheckIn, busy, onCheckIn }) {
  const { t } = useI18n();
  return (
    <div style={{
      display: 'flex', alignItems: 'center', gap: 10, padding: '8px 10px',
      border: '1px solid var(--border)', borderRadius: 10, background: 'var(--card)',
    }}
    >
      <Avatar name={member?.name || ''} photo={member?.photo || null} size="sm" />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--t1)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {member?.name || '—'}
          {memberLabel(member) && (
            <span style={{ fontWeight: 500, color: 'var(--t3)', marginInlineStart: 6 }}>{memberLabel(member)}</span>
          )}
          {extra}
        </div>
        <EligibilityLine eligibility={eligibility} />
      </div>
      <Btn
        variant={eligibility?.ok ? 'success' : 'outline'}
        size="xs"
        disabled={!canCheckIn || !eligibility?.ok || busy}
        onClick={onCheckIn}
      >
        {busy ? <Spinner size="sm" /> : t('Check in')}
      </Btn>
    </div>
  );
}

/**
 * Check members into one scheduled class. Shared by the schedule (staff) and
 * "My classes" (coaches). Every member shown carries the server's verdict on
 * whether their package lets them into this class.
 */
export default function ClassCheckInModal({ slotId, open, onClose, onChanged }) {
  const { t } = useI18n();
  const [roster, setRoster] = useState(null);
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [busyId, setBusyId] = useState(null);
  const [editing, setEditing] = useState(null);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [showQr, setShowQr] = useState(false);
  const searchSeq = useRef(0);

  const loadRoster = useCallback(async () => {
    if (!slotId) return;
    setLoading(true);
    try {
      const res = await getSlotRoster(slotId);
      setRoster(res.data);
    } catch (err) {
      toast.error(err.response?.data?.message || t('Failed to load attendance'));
      setRoster(null);
    } finally {
      setLoading(false);
    }
  }, [slotId, t]);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setResults([]);
    setShowQr(false);
    loadRoster();
  }, [open, loadRoster]);

  const runSearch = useCallback(async (value) => {
    const q = value.trim();
    const seq = ++searchSeq.current;
    if (q.length < 2) {
      setResults([]);
      setSearching(false);
      return;
    }
    setSearching(true);
    try {
      const res = await lookupSlotMembers(slotId, q);
      if (seq === searchSeq.current) setResults(res.data?.results || []);
    } catch {
      if (seq === searchSeq.current) setResults([]);
    } finally {
      if (seq === searchSeq.current) setSearching(false);
    }
  }, [slotId]);

  useEffect(() => {
    if (!open) return undefined;
    const timer = setTimeout(() => runSearch(query), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [query, open, runSearch]);

  const slot = roster?.slot;
  const checkInOpen = Boolean(slot?.checkIn?.open);

  const doCheckIn = async (identifier, key = identifier, source) => {
    if (!identifier || busyId) return;
    setBusyId(String(key));
    try {
      const res = await checkInToSlot(slotId, String(identifier), source);
      const name = res.data?.member?.name || '';
      const left = res.data?.sessionCreditsLeft;
      toast.success(left != null
        ? t('{name} checked in · {count} session credits left', { name, count: left })
        : t('{name} checked in', { name }));
      setQuery('');
      setResults([]);
      await loadRoster();
      onChanged?.();
      document.getElementById(SEARCH_INPUT_ID)?.focus();
    } catch (err) {
      const data = err.response?.data || {};
      toast.error(classCheckInReason(t, data.code, data.message));
      // Refresh verdicts: the class may have filled up or the member got in elsewhere.
      runSearch(query);
    } finally {
      setBusyId(null);
    }
  };

  // Enter: check in the single eligible match, or send a scanned ID straight through.
  const onSearchKeyDown = (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const eligible = results.filter((r) => r.eligibility?.ok);
    if (eligible.length === 1) {
      doCheckIn(eligible[0].member._id);
      return;
    }
    // A card scan lands here before the search returns; send the ID as scanned.
    const scanned = parseScannedIdentifier(query);
    if (scanned && !results.length) doCheckIn(scanned);
  };

  const capacity = Number(slot?.capacity) || 0;
  const seatsTaken = (slot?.checkedInCount || 0) + (slot?.bookedCount || 0);
  const coaches = [
    ...(slot?.coaches || []).map((c) => c.name).filter(Boolean),
    ...(slot?.guestCoachName ? [slot.guestCoachName] : []),
  ].join(', ');

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('Class check-in')}
      size="md"
      footer={<Btn variant="ghost" size="sm" onClick={onClose}>{t('Close')}</Btn>}
    >
      {loading && !roster ? (
        <div style={{ padding: 32, display: 'flex', justifyContent: 'center' }}><Spinner /></div>
      ) : !slot ? (
        <EmptyState message={t('Class not found')} />
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'flex-start' }}>
            <div>
              <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--t1)' }}>
                {slot.session?.name || t('Session')}
              </div>
              <div style={{ fontSize: 12, color: 'var(--t3)', marginTop: 4 }}>
                {hhmm(slot.startAt)}–{hhmm(slot.endAt)}
                {slot.location?.name ? ` · ${slot.location.name}` : ''}
                {coaches ? ` · ${coaches}` : ''}
              </div>
            </div>
            <div style={{
              display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 700,
              color: capacity && seatsTaken >= capacity ? 'var(--red)' : 'var(--t1)', whiteSpace: 'nowrap',
            }}
            >
              <Users size={15} />
              {t('{in} in · {seats}/{capacity} seats', { in: slot.checkedInCount || 0, seats: seatsTaken, capacity })}
            </div>
          </div>

          {!checkInOpen && (
            <Alert type="warning">
              {classCheckInReason(t, slot.checkIn?.code, slot.checkIn?.message)}
              {slot.checkIn?.code === 'CLASS_CHECKIN_NOT_OPEN' && slot.checkIn?.opensAt
                ? ` · ${t('Opens at {time}', { time: hhmm(slot.checkIn.opensAt) })}`
                : ''}
            </Alert>
          )}

          {checkInOpen && (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <Btn variant="outline" size="sm" onClick={() => setCameraOpen(true)}>
                <Camera size={14} /> {t('Scan member QR')}
              </Btn>
              <Btn variant={showQr ? 'primary' : 'outline'} size="sm" onClick={() => setShowQr((v) => !v)}>
                <QrCode size={14} /> {showQr ? t('Hide class QR') : t('Show class QR')}
              </Btn>
            </div>
          )}
          {checkInOpen && showQr && <ClassQrPanel slotId={slotId} />}

          {checkInOpen && (
            <div>
              <Input
                id={SEARCH_INPUT_ID}
                autoFocus
                label={t('Find member')}
                placeholder={t('Scan card, or type member ID or name')}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={onSearchKeyDown}
              />
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, color: 'var(--t3)', marginTop: -2 }}>
                <ScanLine size={12} />
                {t('Each check-in uses one class session from the member’s package')}
              </div>
              {(searching || results.length > 0 || query.trim().length >= 2) && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 10 }}>
                  {searching && results.length === 0 ? (
                    <div style={{ padding: 12, display: 'flex', justifyContent: 'center' }}><Spinner size="sm" /></div>
                  ) : results.length === 0 ? (
                    <div style={{ fontSize: 12, color: 'var(--t3)' }}>{t('No members match')}</div>
                  ) : results.map((row) => (
                    <MemberRow
                      key={row.member._id}
                      member={row.member}
                      eligibility={row.eligibility}
                      extra={row.booked ? <span style={{ fontWeight: 500, color: 'var(--t3)' }}>{' · '}{t('Booked')}</span> : null}
                      canCheckIn={checkInOpen}
                      busy={busyId === String(row.member._id)}
                      onCheckIn={() => doCheckIn(row.member._id)}
                    />
                  ))}
                </div>
              )}
            </div>
          )}

          {(roster.pending || []).length > 0 && (
            <div>
              <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--t2)', marginBottom: 6 }}>
                {t('Booked in the app, not checked in yet ({count})', { count: roster.pending.length })}
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {roster.pending.map((row) => (
                  <MemberRow
                    key={row.bookingId}
                    member={row.member}
                    eligibility={row.eligibility}
                    canCheckIn={checkInOpen}
                    busy={busyId === String(row.member?._id)}
                    onCheckIn={() => doCheckIn(row.member?._id)}
                  />
                ))}
              </div>
            </div>
          )}

          <div>
            <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--t2)', marginBottom: 6 }}>
              {t('Checked in ({count})', { count: (roster.attendees || []).length })}
            </div>
            {(roster.attendees || []).length === 0 ? (
              <div style={{ fontSize: 12, color: 'var(--t3)' }}>{t('No one checked in yet')}</div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                {roster.attendees.map((row, idx) => (
                  <div
                    key={`${row.memberId || row.memberName}-${idx}`}
                    style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, padding: '4px 2px' }}
                  >
                    <CheckCircle2 size={15} color="var(--green)" />
                    <span style={{ fontWeight: 600, color: 'var(--t1)', flex: 1, minWidth: 0 }}>{row.memberName || '—'}</span>
                    <span style={{ fontSize: 12, color: 'var(--t3)' }}>
                      {row.method === 'drop_in' ? t('Drop-in') : (row.packageName || t('Package'))}
                      {' · '}
                      {hhmm(row.checkedInAt)}
                    </span>
                    {row.entryId && (
                      <Btn variant="ghost" size="sm" onClick={() => setEditing(row)}>{t('Edit')}</Btn>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
      <QrCheckInCamera
        open={cameraOpen}
        onClose={() => setCameraOpen(false)}
        onScan={async (identifier) => {
          setCameraOpen(false);
          await doCheckIn(identifier, identifier, 'qr');
        }}
      />
      {editing && (
        <CheckInRecordModal
          entry={{
            _id: editing.entryId,
            time: editing.checkedInAt,
            subscriptionId: editing.subscriptionId,
            member: { _id: editing.memberId, name: editing.memberName },
          }}
          packageOptions={editing.packageOptions || []}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); loadRoster(); onChanged?.(); }}
        />
      )}
    </Modal>
  );
}
