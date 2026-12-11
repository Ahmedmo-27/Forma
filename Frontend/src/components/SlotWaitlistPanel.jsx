import { useCallback, useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { format } from 'date-fns';
import { AlertTriangle, ListOrdered } from 'lucide-react';
import { Btn, Spinner, Input, Alert } from './ui';
import {
  getSlotWaitlist, addToSlotWaitlist, removeFromSlotWaitlist, promoteSlotWaitlistEntry, searchMembersQuick,
} from '../api/endpoints';
import { subscribeLiveEvents } from '../api/live';
import { useI18n } from '../i18n/useI18n';

const SEARCH_DEBOUNCE_MS = 300;

function statusLabel(t, entry) {
  if (entry.status === 'NOTIFIED') {
    return entry.reservationExpiresAt
      ? t('Spot held until {time}', { time: format(new Date(entry.reservationExpiresAt), 'HH:mm') })
      : t('Spot held');
  }
  return t('#{n} in line', { n: entry.position ?? '—' });
}

/**
 * The waitlist of one class, for desk staff: who is waiting, whose spot is
 * held, and actions to add a member, hold a spot out of turn, or remove.
 * Refreshes on live gym events and warns about manual entries whose member
 * has a held spot but no package that covers the class.
 */
export default function SlotWaitlistPanel({ slotId, onChanged }) {
  const { t } = useI18n();
  const [entries, setEntries] = useState([]);
  const [seatsLeft, setSeatsLeft] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState(null);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  const [alerts, setAlerts] = useState([]);
  const slotRef = useRef(slotId);
  slotRef.current = slotId;

  const load = useCallback(async () => {
    if (!slotId) return;
    try {
      const res = await getSlotWaitlist(slotId);
      if (slotRef.current !== slotId) return;
      setEntries(res.data?.entries || []);
      setSeatsLeft(Number(res.data?.seatsLeft) || 0);
    } catch (err) {
      toast.error(err.response?.data?.message || t('Failed to load the waitlist'));
    } finally {
      setLoading(false);
    }
  }, [slotId, t]);

  useEffect(() => {
    setLoading(true);
    setEntries([]);
    setAlerts([]);
    load();
  }, [load]);

  // Live: refresh on any change to this class; keep no-package alerts on screen.
  useEffect(() => {
    if (!slotId) return undefined;
    const stop = subscribeLiveEvents((event) => {
      if (!event || String(event.slotId || '') !== String(slotId)) return;
      if (event.type === 'waitlist-manual-no-package') {
        setAlerts((prev) => (prev.some((a) => a.entryId === event.entryId) ? prev : [...prev, event]));
      }
      load();
    });
    return stop;
  }, [slotId, load]);

  useEffect(() => {
    const term = query.trim();
    if (term.length < 2) {
      setResults([]);
      return undefined;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      searchMembersQuick(term, { signal: controller.signal })
        .then((res) => setResults((res.data?.members || []).slice(0, 6)))
        .catch(() => {});
    }, SEARCH_DEBOUNCE_MS);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [query]);

  const run = async (id, action, success) => {
    setBusyId(id);
    try {
      await action();
      if (success) toast.success(success);
      await load();
      onChanged?.();
    } catch (err) {
      toast.error(err.response?.data?.message || t('Something went wrong. Try again.'));
    } finally {
      setBusyId(null);
    }
  };

  const add = (member) => run(
    `add:${member._id}`,
    () => addToSlotWaitlist(slotId, member._id),
    t('{name} added to the waitlist', { name: member.name || t('Member') }),
  ).then(() => { setQuery(''); setResults([]); });

  const promote = (entry) => run(
    entry.id,
    () => promoteSlotWaitlistEntry(slotId, entry.id),
    t('Spot held for {name}', { name: entry.memberName || t('Member') }),
  );

  const remove = (entry) => run(
    entry.id,
    () => removeFromSlotWaitlist(slotId, entry.id),
    t('Removed from the waitlist'),
  );

  const liveAlerts = alerts.filter((a) => entries.some((e) => e.id === a.entryId && e.status === 'NOTIFIED'));
  const noPackageHolds = entries.filter((e) => e.status === 'NOTIFIED' && e.isManual && !e.hasActivePackage);

  return (
    <div style={{ border: '1px solid var(--border)', borderRadius: 10, padding: '10px 14px', display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, fontWeight: 700, color: 'var(--t2)' }}>
        <ListOrdered size={14} aria-hidden="true" />
        <span>{t('Waitlist ({count})', { count: entries.length })}</span>
        <span style={{ marginInlineStart: 'auto', fontWeight: 500, color: 'var(--t3)' }}>
          {t('{count} seats free', { count: seatsLeft })}
        </span>
      </div>

      {(liveAlerts.length > 0 || noPackageHolds.length > 0) && (
        <Alert type="warning">
          {[...new Map([...noPackageHolds.map((e) => [e.id, e.memberName]), ...liveAlerts.map((a) => [a.entryId, a.memberName])]).values()]
            .map((name) => t('{name} has a held spot but no active package. Contact them before the hold ends.', { name: name || t('Member') }))
            .join(' ')}
        </Alert>
      )}

      {loading ? (
        <div style={{ padding: 12, display: 'flex', justifyContent: 'center' }}><Spinner /></div>
      ) : entries.length === 0 ? (
        <div style={{ fontSize: 13, color: 'var(--t3)' }}>{t('Nobody is waiting for this class.')}</div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          {entries.map((entry) => (
            <div key={entry.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 0', borderTop: '1px solid var(--border)' }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--t1)' }}>
                  {entry.memberName || '—'}
                  {entry.isManual && (
                    <span style={{ fontSize: 11, fontWeight: 500, color: 'var(--t3)' }}>{' · '}{t('Added by staff')}</span>
                  )}
                </div>
                <div style={{ fontSize: 12, color: entry.status === 'NOTIFIED' ? 'var(--green)' : 'var(--t3)' }}>
                  {statusLabel(t, entry)}
                  {entry.phone ? ` · ${entry.phone}` : ''}
                  {!entry.hasActivePackage && (
                    <span style={{ color: 'var(--amber)' }}>
                      {' · '}
                      <AlertTriangle size={11} aria-hidden="true" style={{ verticalAlign: '-1px' }} />
                      {' '}{t('No active package')}
                    </span>
                  )}
                </div>
              </div>
              {entry.status === 'WAITING' && (
                <Btn variant="outline" size="xs" disabled={busyId === entry.id || seatsLeft <= 0} onClick={() => promote(entry)}>
                  {t('Hold spot')}
                </Btn>
              )}
              <Btn variant="ghost" size="xs" disabled={busyId === entry.id} onClick={() => remove(entry)}>
                {t('Remove')}
              </Btn>
            </div>
          ))}
        </div>
      )}
      {entries.some((e) => e.status === 'WAITING') && seatsLeft <= 0 && (
        <div style={{ fontSize: 12, color: 'var(--t3)' }}>
          {t('To hold a spot out of turn, free a seat or raise the class capacity first.')}
        </div>
      )}

      <div>
        <Input
          placeholder={t('Add a member by name or phone')}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        {results.length > 0 && (
          <div style={{ marginTop: 6, display: 'flex', flexDirection: 'column', gap: 4 }}>
            {results.map((m) => (
              <div key={m._id} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
                <span style={{ flex: 1, color: 'var(--t1)' }}>
                  {m.name}
                  {m.phone ? <span style={{ color: 'var(--t3)' }}>{` · ${m.phone}`}</span> : null}
                </span>
                <Btn variant="blue" size="xs" disabled={busyId === `add:${m._id}`} onClick={() => add(m)}>
                  {t('Add to waitlist')}
                </Btn>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
