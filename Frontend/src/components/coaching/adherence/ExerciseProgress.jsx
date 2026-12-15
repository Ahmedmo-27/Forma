import { useMemo, useState } from 'react';
import { Select } from '../../ui';
import { useI18n } from '../../../i18n/useI18n';
import { useFormat } from '../../../i18n/useFormat';
import { exerciseProgress } from '../../../lib/adherence';
import { chartGeometry, formatDelta } from '../../../lib/progress';
import { snapshotName } from '../../../lib/workoutPlan';
import LineChart from '../progress/LineChart';

/** One exercise's best set per workout over time, with a picker for the exercise. */
export default function ExerciseProgress({ workouts }) {
  const { t, lang } = useI18n();
  const { fmtNumber } = useFormat();
  const exercises = useMemo(() => exerciseProgress(workouts), [workouts]);
  const [picked, setPicked] = useState('');
  if (!exercises.length) return null;

  const exercise = exercises.find((e) => e.id === picked) || exercises[0];
  const { points } = exercise;
  const fmt = (v) => fmtNumber(Number(v.toFixed(2)));
  const withUnit = (v) => (exercise.unit === 'kg' ? t('{value} kg', { value: fmt(v) }) : t('{n} reps', { n: fmt(v) }));
  const latest = points[points.length - 1].v;
  const title = exercise.unit === 'kg' ? t('Heaviest set per workout') : t('Most reps in a set per workout');

  return (
    <div style={{ display: 'grid', gap: 8, marginBottom: 14, maxWidth: 640 }}>
      <Select
        label={t('Exercise progress')}
        value={exercise.id}
        onChange={(e) => setPicked(e.target.value)}
        options={exercises.map((e) => ({ value: e.id, label: snapshotName(e, lang) || '—' }))}
      />
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 12, color: 'var(--t2)' }}>
        <span>{title}</span>
        <span style={{ display: 'flex', gap: 6, fontWeight: 700, color: 'var(--t1)' }}>
          {withUnit(latest)}
          {points.length > 1 && <span dir="ltr" style={{ color: 'var(--t3)' }}>{formatDelta(latest - points[0].v, 1)}</span>}
        </span>
      </div>
      <LineChart geo={chartGeometry(points)} label={title} fmt={(v) => fmtNumber(Number(v.toFixed(1)))} formatPoint={(p) => withUnit(p.v)} />
      <div style={{ fontSize: 11, color: 'var(--t4)' }}>{t('Warm-ups are left out. A set ticked without numbers counts as planned.')}</div>
    </div>
  );
}
