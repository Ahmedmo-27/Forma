import { useState } from 'react';
import toast from 'react-hot-toast';
import { Check, MessageSquare, Minus } from 'lucide-react';
import { Btn, Textarea } from '../../ui';
import { useAuth } from '../../../context/AuthContext';
import { saveWorkoutFeedback } from '../../../api/coachingOversight';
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
  // Only workouts the member logged alone carry these.
  if (set.actualDistanceM != null) parts.push(t('{n} m', { n: set.actualDistanceM }));
  if (set.actualDurationSec != null) parts.push(t('{n} sec', { n: set.actualDurationSec }));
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

// Who may write a note; the server still checks the coach is theirs and PT is active.
const NOTE_ROLES = new Set(['Coach', 'Head Coach']);
const NOTE_MAX = 1000;

/** The coach's note on one workout or form clip. The member sees it in the app. */
export function CoachNote({ memberId, workout }) {
  const { t } = useI18n();
  const { fmtDate } = useFormat();
  const { user } = useAuth();
  const [saved, setSaved] = useState(workout.feedback || null);
  const [text, setText] = useState(null); // null: not editing
  const [busy, setBusy] = useState(false);
  const canWrite = Boolean(memberId && workout.logId && NOTE_ROLES.has(user?.role));
  if (!saved && !canWrite) return null;

  const save = async () => {
    setBusy(true);
    try {
      const res = await saveWorkoutFeedback(memberId, workout.kind, workout.logId, text.trim());
      setSaved(res.data.feedback);
      setText(null);
      toast.success(res.data.feedback ? t('Note saved. The member can see it in the app.') : t('Note removed'));
    } catch (err) {
      toast.error(err?.response?.data?.message || t('Could not save the note'));
    } finally {
      setBusy(false);
    }
  };

  if (text != null) {
    return (
      <div style={{ marginTop: 12, display: 'grid', gap: 8 }}>
        <Textarea
          label={t('Your note to the member')}
          hint={t('They see it under this workout in the app. Leave it empty to remove the note.')}
          value={text}
          maxLength={NOTE_MAX}
          onChange={(e) => setText(e.target.value)}
          autoFocus
        />
        <div style={{ display: 'flex', gap: 8 }}>
          <Btn size="sm" onClick={save} disabled={busy}>{t('Save note')}</Btn>
          <Btn size="sm" variant="outline" onClick={() => setText(null)} disabled={busy}>{t('Cancel')}</Btn>
        </div>
      </div>
    );
  }
  return (
    <div style={{ marginTop: 12, padding: '8px 10px', borderRadius: 8, background: 'var(--bg)', border: '1px solid var(--border)', display: 'grid', gap: 6 }}>
      {saved && (
        <div style={{ fontSize: 13, color: 'var(--t1)' }}>
          <div style={{ fontSize: 11, color: 'var(--t3)', marginBottom: 2 }}>
            {t('Note from {coach}', { coach: saved.coachName || t('the coach') })}
            {saved.at && <> · {fmtDate(saved.at, { day: '2-digit', month: 'short' })}</>}
          </div>
          <div style={{ whiteSpace: 'pre-wrap' }}><bdi>{saved.text}</bdi></div>
        </div>
      )}
      {canWrite && (
        <div>
          <Btn size="sm" variant="outline" onClick={() => setText(saved?.text || '')}>
            <MessageSquare size={13} aria-hidden="true" /> {saved ? t('Change note') : t('Add a note')}
          </Btn>
        </div>
      )}
    </div>
  );
}

/** The member's logged workouts: a progress chart per exercise, then every workout, newest first, with each set's plan beside what they actually did. */
export default function WorkoutLogList({ workouts = [], memberId = null }) {
  const { t } = useI18n();
  const { fmtDate } = useFormat();
  const types = setTypeLabels(t);
  const [shown, setShown] = useState(PAGE);
  if (!workouts.length) return <div style={{ fontSize: 12, color: 'var(--t4)' }}>{t('No workouts logged in this period')}</div>;
  return (
    <div style={{ display: 'grid', gap: 8 }}>
      <ExerciseProgress workouts={workouts} />
      {workouts.slice(0, shown).map((w, i) => (
        <details key={w.logId || `${w.planId}-${w.date}`} open={i === 0} style={{ border: '1px solid var(--border)', borderRadius: 10, padding: '10px 12px' }}>
          <summary style={{ cursor: 'pointer', fontSize: 13, color: 'var(--t2)' }}>
            <b style={{ color: 'var(--t1)' }}>{fmtDate(`${w.date}T12:00:00`, { weekday: 'short', day: '2-digit', month: 'short' })}</b>
            {[w.dayName, w.planTitle].filter(Boolean).map((s) => <span key={s}> · <bdi>{s}</bdi></span>)}
            {' · '}
            <bdi>{w.setsTotal == null ? t('{done} sets done', { done: w.setsDone }) : t('{done} of {total} sets', { done: w.setsDone, total: w.setsTotal })}</bdi>
          </summary>
          {w.exercises.map((ex) => <ExerciseSets key={ex.number} exercise={ex} types={types} />)}
          <CoachNote memberId={memberId} workout={w} />
        </details>
      ))}
      {workouts.length > shown && <Btn size="sm" variant="outline" onClick={() => setShown(shown + PAGE)}>{t('Show more')}</Btn>}
    </div>
  );
}
