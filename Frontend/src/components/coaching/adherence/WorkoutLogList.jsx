import { useState } from 'react';
import { Check, Minus } from 'lucide-react';
import { Btn } from '../../ui';
import { useI18n } from '../../../i18n/useI18n';
import { useFormat } from '../../../i18n/useFormat';
import { snapshotName } from '../../../lib/workoutPlan';
import { setSummary, setTypeLabels } from '../workout/workoutLabels';
import ExerciseProgress from './ExerciseProgress';

const PAGE = 10;

const cell = { padding: '4px 8px', textAlign: 'start' };

/** What the member typed for a set; a bare tick means they did it as the coach planned. */
function loggedText(set, t) {
  const parts = [];
  if (set.actualReps != null) parts.push(t('{n} reps', { n: set.actualReps }));
  if (set.actualWeightKg != null) parts.push(t('{value} kg', { value: set.actualWeightKg }));
  if (parts.length) return parts.join(' · ');
  return set.done ? t('Done as planned') : '—';
}

function ExerciseSets({ exercise, types }) {
  const { t, lang } = useI18n();
  return (
    <div style={{ marginTop: 10 }}>
      <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--t1)' }}>
        {snapshotName(exercise, lang) || t('Exercise {number}', { number: exercise.number })}
      </div>
      <table style={{ width: '100%', tableLayout: 'fixed', borderCollapse: 'collapse', fontSize: 12, color: 'var(--t2)' }}>
        <thead>
          <tr style={{ color: 'var(--t3)' }}>
            <th style={{ ...cell, width: 28 }}>#</th>
            <th style={cell}>{t('Planned')}</th>
            <th style={cell}>{t('Logged')}</th>
            <th style={{ ...cell, width: 56 }}>{t('Done')}</th>
          </tr>
        </thead>
        <tbody>
          {exercise.sets.map((set) => (
            <tr key={set.number} style={{ borderTop: '1px solid var(--border)' }}>
              <td style={cell}>{set.number}</td>
              <td style={cell}>{set.target ? setSummary(set.target, exercise.trackingType, t, types) : '—'}</td>
              <td style={{ ...cell, fontWeight: 700, color: 'var(--t1)' }}>{loggedText(set, t)}</td>
              <td style={cell}>
                {set.done
                  ? <Check size={14} color="var(--green)" role="img" aria-label={t('Done')} />
                  : <Minus size={14} color="var(--t4)" role="img" aria-label={t('Not ticked')} />}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The member's logged workouts: a progress chart per exercise, then every workout, newest first, with each set's plan beside what they actually did. */
export default function WorkoutLogList({ workouts = [] }) {
  const { t } = useI18n();
  const { fmtDate } = useFormat();
  const types = setTypeLabels(t);
  const [shown, setShown] = useState(PAGE);
  if (!workouts.length) return <div style={{ fontSize: 12, color: 'var(--t4)' }}>{t('No workouts logged in this period')}</div>;
  return (
    <div style={{ display: 'grid', gap: 8 }}>
      <ExerciseProgress workouts={workouts} />
      {workouts.slice(0, shown).map((w, i) => (
        <details key={`${w.planId}-${w.date}`} open={i === 0} style={{ border: '1px solid var(--border)', borderRadius: 10, padding: '10px 12px' }}>
          <summary style={{ cursor: 'pointer', fontSize: 13, color: 'var(--t2)' }}>
            <b style={{ color: 'var(--t1)' }}>{fmtDate(`${w.date}T12:00:00`, { weekday: 'short', day: '2-digit', month: 'short' })}</b>
            {[w.dayName, w.planTitle].filter(Boolean).map((s) => <span key={s}> · <bdi>{s}</bdi></span>)}
            {' · '}
            <bdi>{w.setsTotal == null ? t('{done} sets done', { done: w.setsDone }) : t('{done} of {total} sets', { done: w.setsDone, total: w.setsTotal })}</bdi>
          </summary>
          {w.exercises.map((ex) => <ExerciseSets key={ex.number} exercise={ex} types={types} />)}
        </details>
      ))}
      {workouts.length > shown && <Btn size="sm" variant="outline" onClick={() => setShown(shown + PAGE)}>{t('Show more')}</Btn>}
    </div>
  );
}
