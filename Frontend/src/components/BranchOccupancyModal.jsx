import { useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { Plus, Trash2, Users } from 'lucide-react';
import { Modal, Btn, Input, Switch, Spinner, Alert } from './ui';
import { getLocationOccupancy, updateLocationOccupancy } from '../api/endpoints';
import { useI18n } from '../i18n/useI18n';

const DAYS = [0, 1, 2, 3, 4, 5, 6];
const LEVEL_COLORS = {
  quiet: '#059669',
  moderate: '#2563EB',
  busy: '#D97706',
  packed: '#DC2626',
};

let rowSeq = 0;
const nextRowId = () => `peak-${(rowSeq += 1)}`;

/** Stored windows are one per day; the editor groups days that share a time range. */
function groupWindows(peakHours = []) {
  const rows = new Map();
  for (const w of peakHours) {
    const key = `${w.start}-${w.end}`;
    if (!rows.has(key)) rows.set(key, { start: w.start, end: w.end, days: [] });
    rows.get(key).days.push(w.day);
  }
  return [...rows.values()].map((r) => ({ ...r, id: nextRowId(), days: [...new Set(r.days)].sort() }));
}

function expandRows(rows) {
  const seen = new Set();
  const out = [];
  for (const r of rows) {
    for (const day of r.days) {
      const key = `${day}-${r.start}-${r.end}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ day, start: r.start, end: r.end });
    }
  }
  return out;
}

function intOrNull(v) {
  if (v === '' || v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n) : NaN;
}

function levelLabel(t, level) {
  return {
    quiet: t('Quiet'),
    moderate: t('Moderate'),
    busy: t('Busy'),
    packed: t('Packed'),
  }[level] || '';
}

/**
 * Busy number, peak hours and visit lengths for one branch, with its live headcount.
 * Owner and General Manager only (the API enforces it too).
 */
export default function BranchOccupancyModal({ location, onClose, onSaved }) {
  const { t } = useI18n();
  const initial = location?.occupancy || {};
  const [enabled, setEnabled] = useState(initial.enabled === true);
  const [busyAt, setBusyAt] = useState(initial.busyAt == null ? '' : String(initial.busyAt));
  const [packedAt, setPackedAt] = useState(initial.packedAt == null ? '' : String(initial.packedAt));
  const [showHeadcount, setShowHeadcount] = useState(initial.showHeadcount === true);
  const [visitMinutes, setVisitMinutes] = useState(String(initial.visitMinutes ?? 120));
  const [classBufferMinutes, setClassBufferMinutes] = useState(String(initial.classBufferMinutes ?? 15));
  const [rows, setRows] = useState(() => groupWindows(initial.peakHours));
  const [liveStatus, setLiveStatus] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const dayLabels = [t('Sun'), t('Mon'), t('Tue'), t('Wed'), t('Thu'), t('Fri'), t('Sat')];

  useEffect(() => {
    let alive = true;
    getLocationOccupancy({ fresh: true })
      .then(({ data }) => {
        if (!alive) return;
        setLiveStatus(data?.branches?.find((b) => b.locationId === String(location._id)) || null);
      })
      .catch(() => {});
    return () => { alive = false; };
  }, [location._id]);

  const busyNum = intOrNull(busyAt);
  const packedNum = intOrNull(packedAt);
  const effectivePacked = packedNum || (busyNum ? Math.ceil(busyNum * 1.5) : null);
  const scale = useMemo(() => {
    if (!busyNum || Number.isNaN(busyNum)) return null;
    return [
      { level: 'quiet', range: t('under {n}', { n: Math.ceil(busyNum / 2) }) },
      { level: 'moderate', range: `${Math.ceil(busyNum / 2)}–${busyNum - 1}` },
      { level: 'busy', range: `${busyNum}–${effectivePacked - 1}` },
      { level: 'packed', range: t('{n} or more', { n: effectivePacked }) },
    ];
  }, [busyNum, effectivePacked, t]);

  const updateRow = (i, patch) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const toggleDay = (i, day) => setRows((rs) => rs.map((r, j) => {
    if (j !== i) return r;
    const days = r.days.includes(day) ? r.days.filter((d) => d !== day) : [...r.days, day].sort();
    return { ...r, days };
  }));

  const save = async () => {
    setError('');
    if (busyNum !== null && (Number.isNaN(busyNum) || busyNum < 1)) {
      setError(t('The busy number must be a whole number of at least 1'));
      return;
    }
    if (packedNum !== null && (Number.isNaN(packedNum) || !busyNum || packedNum <= busyNum)) {
      setError(t('The packed number must be above the busy number'));
      return;
    }
    const visit = intOrNull(visitMinutes);
    const buffer = intOrNull(classBufferMinutes);
    if (!(visit >= 30 && visit <= 300)) {
      setError(t('A gym visit must be between 30 and 300 minutes'));
      return;
    }
    if (!(buffer >= 0 && buffer <= 60)) {
      setError(t('The time after a class must be between 0 and 60 minutes'));
      return;
    }
    if (rows.some((r) => !r.start || !r.end || r.start === r.end || r.days.length === 0)) {
      setError(t('Each peak time needs a start, a different end and at least one day'));
      return;
    }
    setSaving(true);
    try {
      const { data } = await updateLocationOccupancy(location._id, {
        enabled,
        busyAt: busyNum,
        packedAt: packedNum,
        showHeadcount,
        visitMinutes: visit,
        classBufferMinutes: buffer,
        peakHours: expandRows(rows),
      });
      toast.success(t('Busyness settings saved for {branch}', { branch: location.name }));
      onSaved?.(data?.location);
      onClose?.();
    } catch (err) {
      setError(err.normalized?.message || err.response?.data?.message || t('Save failed'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={t('Busyness · {branch}', { branch: location.name })}
      size="lg"
      footer={(
        <>
          <Btn variant="ghost" onClick={onClose} disabled={saving}>{t('Cancel')}</Btn>
          <Btn variant="primary" onClick={save} disabled={saving}>
            {saving ? <><Spinner size="sm" /> {t('Saving…')}</> : t('Save changes')}
          </Btn>
        </>
      )}
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div style={{
          display: 'flex', alignItems: 'center', gap: 12, padding: '12px 14px', borderRadius: 10,
          background: 'var(--bg2, #F3F4F6)',
        }}
        >
          <Users size={20} aria-hidden style={{ color: 'var(--navy)' }} />
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--t1)' }}>
              {liveStatus == null
                ? t('Checking who is in…')
                : t('{n} members in the branch now', { n: liveStatus.count ?? 0 })}
              {liveStatus?.percent != null && ` · ${t('{p}% capacity', { p: liveStatus.percent })}`}
            </div>
            <div style={{ fontSize: 11, color: 'var(--t4)' }}>
              {t('Use this to pick a busy number that matches your floor.')}
            </div>
          </div>
          {liveStatus?.level && (
            <span style={{ fontSize: 12, fontWeight: 800, color: LEVEL_COLORS[liveStatus.level] }}>
              {levelLabel(t, liveStatus.level)}
            </span>
          )}
        </div>

        <Switch
          label={t('Show busyness in the member app')}
          hint={t('Members see how busy this branch is and its peak hours on the home screen.')}
          checked={enabled}
          onChange={setEnabled}
        />

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
          <Input
            label={t('Busy at (members)')}
            type="number"
            min="1"
            value={busyAt}
            onChange={(e) => setBusyAt(e.target.value)}
            placeholder={t('e.g. 40')}
            hint={t('How many members in the branch at once feels busy')}
          />
          <Input
            label={t('Packed at (members)')}
            type="number"
            min="2"
            value={packedAt}
            onChange={(e) => setPackedAt(e.target.value)}
            placeholder={busyNum ? String(Math.ceil(busyNum * 1.5)) : ''}
            hint={t('Counts as 100% capacity. Leave blank for 1.5 x the busy number')}
          />
        </div>

        {scale && (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {scale.map((s) => (
              <span
                key={s.level}
                style={{
                  fontSize: 12, padding: '4px 10px', borderRadius: 999,
                  border: `1px solid ${LEVEL_COLORS[s.level]}`, color: LEVEL_COLORS[s.level], fontWeight: 600,
                }}
              >
                {levelLabel(t, s.level)} · <span dir="ltr" style={{ unicodeBidi: 'isolate' }}>{s.range}</span>
              </span>
            ))}
          </div>
        )}

        <Switch
          label={t('Show the number of members')}
          hint={t('Off: members see only the level (Quiet, Moderate, Busy, Packed).')}
          checked={showHeadcount}
          onChange={setShowHeadcount}
        />

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
          <Input
            label={t('Gym visit length (minutes)')}
            type="number"
            min="30"
            max="300"
            value={visitMinutes}
            onChange={(e) => setVisitMinutes(e.target.value)}
            hint={t('How long an open-gym or PT check-in counts as being in the branch')}
          />
          <Input
            label={t('Time after a class (minutes)')}
            type="number"
            min="0"
            max="60"
            value={classBufferMinutes}
            onChange={(e) => setClassBufferMinutes(e.target.value)}
            hint={t('A class check-in counts until the class ends plus this time')}
          />
        </div>

        <div>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
            <div>
              <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--t1)' }}>{t('Peak hours')}</div>
              <div style={{ fontSize: 11, color: 'var(--t4)' }}>
                {t('Your usual busy times. An end before the start runs past midnight.')}
              </div>
            </div>
            <Btn
              variant="ghost"
              size="sm"
              onClick={() => setRows((rs) => [...rs, { id: nextRowId(), start: '17:00', end: '21:00', days: [...DAYS] }])}
            >
              <Plus size={14} /> {t('Add peak time')}
            </Btn>
          </div>
          {rows.length === 0 && (
            <p style={{ fontSize: 12, color: 'var(--t4)', margin: 0 }}>{t('No peak hours yet.')}</p>
          )}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {rows.map((r, i) => (
              <div
                key={r.id}
                style={{
                  display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap',
                  padding: '10px 12px', borderRadius: 10, border: '1px solid var(--border, #E5E7EB)',
                }}
              >
                <div style={{ display: 'flex', gap: 4 }} role="group" aria-label={t('Days')}>
                  {DAYS.map((d) => {
                    const on = r.days.includes(d);
                    return (
                      <button
                        key={d}
                        type="button"
                        aria-pressed={on}
                        onClick={() => toggleDay(i, d)}
                        style={{
                          minWidth: 38, padding: '5px 6px', borderRadius: 8, fontSize: 11, fontWeight: 700,
                          fontFamily: 'inherit', cursor: 'pointer',
                          border: on ? '1px solid var(--navy)' : '1px solid var(--border, #E5E7EB)',
                          background: on ? 'var(--navy)' : 'transparent',
                          color: on ? '#fff' : 'var(--t3, #6B7280)',
                        }}
                      >
                        {dayLabels[d]}
                      </button>
                    );
                  })}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }} dir="ltr">
                  <input
                    type="time"
                    aria-label={t('Start time')}
                    value={r.start}
                    onChange={(e) => updateRow(i, { start: e.target.value })}
                    style={timeInput}
                  />
                  <span style={{ color: 'var(--t4)' }}>–</span>
                  <input
                    type="time"
                    aria-label={t('End time')}
                    value={r.end}
                    onChange={(e) => updateRow(i, { end: e.target.value })}
                    style={timeInput}
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}
                  aria-label={t('Remove peak time')}
                  style={{
                    marginInlineStart: 'auto', background: 'none', border: '1px solid #FECACA', borderRadius: 8,
                    width: 32, height: 32, cursor: 'pointer', color: '#DC2626',
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                  }}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
          </div>
        </div>

        {error && <Alert type="error">{error}</Alert>}
      </div>
    </Modal>
  );
}

const timeInput = {
  padding: '6px 8px', borderRadius: 8, border: '1px solid var(--border, #E5E7EB)',
  fontFamily: 'inherit', fontSize: 13, background: 'var(--card, #fff)', color: 'var(--t1)',
};
