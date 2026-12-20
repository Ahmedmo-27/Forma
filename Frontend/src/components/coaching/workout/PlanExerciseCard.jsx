import { ArrowUp, ArrowDown, Trash2, GripVertical } from 'lucide-react';
import { Input, Select, Textarea } from '../../ui';
import ExerciseImage from '../../coach/ExerciseImage';
import SetsTable from './SetsTable';
import { useI18n } from '../../../i18n/useI18n';
import { muscleLabels } from '../../../lib/exerciseForm';
import { snapshotName, thumbImage } from '../../../lib/workoutPlan';

/** One exercise of a plan day: name and picture, sets, rest, tempo, superset, machine and notes. */

const iconBtn = (disabled) => ({
  border: '1px solid var(--border-md)', background: 'var(--card, #fff)', borderRadius: 6, padding: 5, display: 'flex',
  cursor: disabled ? 'not-allowed' : 'pointer', opacity: disabled ? 0.4 : 1, color: 'var(--t2)',
});

const SUPERSET_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];

export default function PlanExerciseCard({ row, index, count, devices = [], readOnly, onChange, onMove, onRemove, gripProps }) {
  const { t, lang } = useI18n();
  const muscles = muscleLabels(t);
  const name = snapshotName(row, lang);
  const other = lang === 'ar' ? row.nameSnapshot?.en : row.nameSnapshot?.ar;
  const set = (field, value) => onChange({ ...row, [field]: value });

  const machineOptions = [
    { value: '', label: t('No machine') },
    ...devices.map((d) => ({ value: d.id, label: d.locationName ? `${d.title} · ${d.locationName}` : d.title })),
  ];
  if (row.equipmentId && !devices.some((d) => d.id === row.equipmentId)) {
    machineOptions.push({ value: row.equipmentId, label: row.equipmentLabel || t('Machine') });
  }

  return (
    <div style={{ border: '1px solid var(--border)', borderRadius: 10, background: 'var(--card, #fff)', padding: 12, display: 'grid', gap: 10 }}>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
        {!readOnly && gripProps && (
          <button {...gripProps} aria-label={t('Drag to reorder')} title={t('Drag to reorder')} style={{ ...iconBtn(false), ...gripProps.style, border: 0, padding: 2 }}>
            <GripVertical size={16} />
          </button>
        )}
        <ExerciseImage image={thumbImage(row.thumbnailUrl)} alt={name} style={{ width: 48, height: 48, flexShrink: 0 }} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--t1)', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {index + 1}. {name || t('Exercise')}
          </div>
          <div style={{ fontSize: 12, color: 'var(--t3)' }}>
            {[other && other !== name ? other : null, muscles[row.primaryMuscle] || null].filter(Boolean).join(' · ')}
          </div>
        </div>
        {!readOnly && (
          <div style={{ display: 'flex', gap: 4, flexShrink: 0 }}>
            <button type="button" aria-label={t('Move up')} title={t('Move up')} disabled={index === 0} onClick={() => onMove(-1)} style={iconBtn(index === 0)}>
              <ArrowUp size={14} />
            </button>
            <button type="button" aria-label={t('Move down')} title={t('Move down')} disabled={index >= count - 1} onClick={() => onMove(1)} style={iconBtn(index >= count - 1)}>
              <ArrowDown size={14} />
            </button>
            <button type="button" aria-label={t('Remove exercise')} title={t('Remove exercise')} onClick={onRemove} style={{ ...iconBtn(false), color: 'var(--red)' }}>
              <Trash2 size={14} />
            </button>
          </div>
        )}
      </div>

      <SetsTable sets={row.sets || []} trackingType={row.trackingType} readOnly={readOnly} onChange={(sets) => set('sets', sets)} />

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 8 }}>
        <Input
          label={t('Rest (seconds)')}
          type="number"
          min={0}
          max={3600}
          step={15}
          value={row.restSec ?? ''}
          disabled={readOnly}
          onChange={(e) => set('restSec', e.target.value)}
        />
        <Input
          label={t('Tempo')}
          placeholder={t('e.g. 3-1-1-0')}
          maxLength={20}
          value={row.tempo || ''}
          disabled={readOnly}
          onChange={(e) => set('tempo', e.target.value)}
        />
        <Select clearable
          label={t('Superset')}
          value={row.supersetGroup || ''}
          disabled={readOnly}
          onChange={(e) => set('supersetGroup', e.target.value || null)}
          options={[{ value: '', label: t('None') }, ...SUPERSET_LETTERS.map((l) => ({ value: l, label: t('Group {letter}', { letter: l }) }))]}
        />
        <Select clearable
          label={t('Machine')}
          value={row.equipmentId || ''}
          disabled={readOnly}
          onChange={(e) => {
            const device = devices.find((d) => d.id === e.target.value);
            onChange({ ...row, equipmentId: e.target.value || null, equipmentLabel: device ? device.title : e.target.value ? row.equipmentLabel : null });
          }}
          options={machineOptions}
        />
      </div>
      <Textarea
        label={t('Coach notes')}
        rows={2}
        maxLength={500}
        value={row.notes || ''}
        disabled={readOnly}
        placeholder={t('Cues for the member, e.g. pause at the bottom')}
        onChange={(e) => set('notes', e.target.value)}
      />
    </div>
  );
}
