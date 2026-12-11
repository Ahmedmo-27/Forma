import { Plus, X } from 'lucide-react';
import { Btn } from '../../ui';
import { useI18n } from '../../../i18n/useI18n';
import { LIMITS, SET_TYPES, defaultSet, removeAt, replaceAt } from '../../../lib/workoutPlan';
import { setTypeLabels } from './workoutLabels';

/**
 * The sets of one plan exercise. Columns follow the exercise's tracking type:
 *   reps_weight: reps (or a range), kg, RPE · reps: reps, RPE · time: seconds, RPE · distance_time: metres, seconds.
 */

const cell = {
  width: '100%', minWidth: 0, padding: '6px 6px', fontSize: 13, borderRadius: 6, border: '1px solid var(--border-md)',
  background: 'var(--card, #fff)', color: 'var(--t1)', fontFamily: 'inherit', textAlign: 'center',
};

function NumberCell({ value, onChange, disabled, min = 0, max, step = 1, label }) {
  return (
    <input
      type="number"
      inputMode="decimal"
      aria-label={label}
      value={value ?? ''}
      min={min}
      max={max}
      step={step}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value)}
      style={cell}
    />
  );
}

export default function SetsTable({ sets = [], trackingType = 'reps_weight', readOnly, onChange }) {
  const { t } = useI18n();
  const typeLabels = setTypeLabels(t);
  const showReps = trackingType === 'reps_weight' || trackingType === 'reps';
  const showWeight = trackingType === 'reps_weight';
  const showDistance = trackingType === 'distance_time';
  const showDuration = trackingType === 'time' || trackingType === 'distance_time';
  const showRpe = trackingType !== 'distance_time';

  const columns = [
    { key: 'n', label: '#', width: '28px' },
    { key: 'type', label: t('Type'), width: 'minmax(84px, 1.2fr)' },
    showReps && { key: 'reps', label: t('Reps'), width: 'minmax(96px, 1.4fr)' },
    showWeight && { key: 'kg', label: t('kg'), width: 'minmax(56px, 1fr)' },
    showDistance && { key: 'm', label: t('Metres'), width: 'minmax(64px, 1fr)' },
    showDuration && { key: 's', label: t('Seconds'), width: 'minmax(64px, 1fr)' },
    showRpe && { key: 'rpe', label: t('RPE'), width: 'minmax(48px, 0.8fr)' },
    !readOnly && { key: 'x', label: '', width: '28px' },
  ].filter(Boolean);
  const grid = { display: 'grid', gridTemplateColumns: columns.map((c) => c.width).join(' '), gap: 6, alignItems: 'center' };

  const setField = (index, field, value) => onChange(replaceAt(sets, index, { ...sets[index], [field]: value }));

  return (
    <div style={{ display: 'grid', gap: 6, overflowX: 'auto' }}>
      <div style={{ ...grid, fontSize: 11, fontWeight: 700, color: 'var(--t3)', minWidth: 300 }}>
        {columns.map((c) => <span key={c.key} style={{ textAlign: 'center' }}>{c.label}</span>)}
      </div>
      {sets.map((set, i) => (
        // Sets have no ids; their position is their identity.
        <div key={i} style={{ ...grid, minWidth: 300 }}>
          <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--t3)', textAlign: 'center' }}>{i + 1}</span>
          <select
            aria-label={t('Set type')}
            value={set.type || 'working'}
            disabled={readOnly}
            onChange={(e) => setField(i, 'type', e.target.value)}
            style={{ ...cell, textAlign: 'start' }}
          >
            {SET_TYPES.map((type) => <option key={type} value={type}>{typeLabels[type]}</option>)}
          </select>
          {showReps && (
            <span style={{ display: 'flex', alignItems: 'center', gap: 3 }}>
              <NumberCell label={t('Reps')} value={set.reps} max={500} disabled={readOnly} onChange={(v) => setField(i, 'reps', v)} />
              <span style={{ color: 'var(--t4)' }}>–</span>
              <NumberCell label={t('Up to (reps)')} value={set.repsMax} max={500} disabled={readOnly} onChange={(v) => setField(i, 'repsMax', v)} />
            </span>
          )}
          {showWeight && <NumberCell label={t('kg')} value={set.targetWeightKg} max={1000} step={0.5} disabled={readOnly} onChange={(v) => setField(i, 'targetWeightKg', v)} />}
          {showDistance && <NumberCell label={t('Metres')} value={set.distanceM} max={100000} disabled={readOnly} onChange={(v) => setField(i, 'distanceM', v)} />}
          {showDuration && <NumberCell label={t('Seconds')} value={set.durationSec} max={36000} step={5} disabled={readOnly} onChange={(v) => setField(i, 'durationSec', v)} />}
          {showRpe && <NumberCell label={t('RPE')} value={set.targetRpe} min={1} max={10} step={0.5} disabled={readOnly} onChange={(v) => setField(i, 'targetRpe', v)} />}
          {!readOnly && (
            <button
              type="button"
              aria-label={t('Remove set')}
              title={t('Remove set')}
              onClick={() => onChange(removeAt(sets, i))}
              style={{ border: 'none', background: 'none', cursor: 'pointer', color: 'var(--t3)', padding: 4, display: 'flex' }}
            >
              <X size={14} />
            </button>
          )}
        </div>
      ))}
      {!readOnly && (
        <div>
          <Btn
            size="sm"
            variant="ghost"
            disabled={sets.length >= LIMITS.setsPerExercise}
            onClick={() => onChange([...sets, defaultSet(trackingType, sets[sets.length - 1])])}
          >
            <Plus size={13} /> {t('Add set')}
          </Btn>
        </div>
      )}
    </div>
  );
}
