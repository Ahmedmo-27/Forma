/** Labels shared by the workout plan builder and the Plans tab. Every string is a literal t() key for the i18n audit. */

export function goalLabels(t) {
  return {
    general: t('General fitness'), hypertrophy: t('Muscle gain'), strength: t('Strength'), fat_loss: t('Fat loss'),
    endurance: t('Endurance'), mobility: t('Mobility'),
  };
}

export function setTypeLabels(t) {
  return { warmup: t('Warm-up'), working: t('Working'), dropset: t('Drop set'), failure: t('To failure') };
}

export function weekdayShortLabels(t) {
  return [t('Sun'), t('Mon'), t('Tue'), t('Wed'), t('Thu'), t('Fri'), t('Sat')];
}

/** One planned set as text: "8–12 · 60 kg (Warm-up)". */
export function setSummary(set, trackingType, t, types) {
  const parts = [];
  if (trackingType === 'time') {
    if (set.durationSec) parts.push(t('{n} sec', { n: set.durationSec }));
  } else if (trackingType === 'distance_time') {
    if (set.distanceM) parts.push(t('{n} m', { n: set.distanceM }));
    if (set.durationSec) parts.push(t('{n} sec', { n: set.durationSec }));
  } else {
    if (set.reps != null) parts.push(set.repsMax ? `${set.reps}–${set.repsMax}` : String(set.reps));
    if (set.targetWeightKg != null) parts.push(`${set.targetWeightKg} ${t('kg')}`);
  }
  if (set.targetRpe) parts.push(`RPE ${set.targetRpe}`);
  const kind = set.type && set.type !== 'working' ? ` (${types[set.type]})` : '';
  return (parts.join(' · ') || '—') + kind;
}

/** A message for one problem from lib/workoutPlan.js draftProblems. Days, exercises and sets count from 1. */
export function problemMessage(problem, t) {
  const day = (problem.day ?? 0) + 1;
  const exercise = (problem.exercise ?? 0) + 1;
  const set = (problem.set ?? 0) + 1;
  switch (problem.code) {
    case 'too_many_days': return t('A plan can have at most 7 days');
    case 'day_name': return t('Day {day} needs a name', { day });
    case 'too_many_exercises': return t('Day {day} has more than 20 exercises', { day });
    case 'too_many_sets': return t('Day {day}, exercise {exercise} has more than 12 sets', { day, exercise });
    case 'rep_range': return t('Day {day}, exercise {exercise}, set {set}: the top of the rep range is below the bottom', { day, exercise, set });
    case 'rpe': return t('Day {day}, exercise {exercise}, set {set}: RPE must be between 1 and 10', { day, exercise, set });
    case 'superset': return t('Day {day}, exercise {exercise}: use a letter for the superset', { day, exercise });
    default: return t('Something went wrong');
  }
}
