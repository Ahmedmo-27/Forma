/**
 * Pure helpers for the workout plan builder (pages/coach/plans/WorkoutPlanBuilder.jsx).
 * The limits and lists match Backend/src/validation/workoutPlanSchemas.js and models/WorkoutPlan.js.
 * Every edit helper returns a new object; nothing is changed in place.
 */

export const LIMITS = { days: 7, exercisesPerDay: 20, setsPerExercise: 12 };
export const PLAN_GOALS = ['general', 'hypertrophy', 'strength', 'fat_loss', 'endurance', 'mobility'];
export const SET_TYPES = ['warmup', 'working', 'dropset', 'failure'];
export const WEEKDAYS = [0, 1, 2, 3, 4, 5, 6]; // 0 = Sunday
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/** A number from an input value: '' and junk become null. */
export function toNumber(value) {
  if (value === '' || value == null) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/** A day key the plan doesn't use yet (the backend keeps it; workout logs point at it). */
export function newDayKey(days = [], random = Math.random) {
  const taken = new Set(days.map((d) => d.key));
  let key;
  do key = `d${Math.floor(random() * 0xffffffff).toString(16).padStart(8, '0')}`; while (taken.has(key));
  return key;
}

/** A new set for this tracking type, copying the previous set's targets when there is one. */
export function defaultSet(trackingType, previous) {
  if (previous) return { ...previous };
  if (trackingType === 'time') return { type: 'working', durationSec: 60 };
  if (trackingType === 'distance_time') return { type: 'working', distanceM: 1000, durationSec: null };
  if (trackingType === 'reps') return { type: 'working', reps: 12 };
  return { type: 'working', reps: 10, targetWeightKg: null };
}

/** A plan row for an exercise picked from the library (the search API's shape). */
export function exerciseFromLibrary(exercise, { sets = 3 } = {}) {
  const trackingType = exercise.trackingType || 'reps_weight';
  const first = defaultSet(trackingType);
  return {
    exerciseKind: exercise.kind,
    exerciseId: exercise.id,
    nameSnapshot: { en: exercise.name?.en || null, ar: exercise.name?.ar || null },
    primaryMuscle: exercise.primaryMuscle || null,
    trackingType,
    thumbnailUrl: exercise.thumbnail?.url || null,
    equipmentId: null,
    equipmentLabel: null,
    supersetGroup: null,
    restSec: trackingType === 'time' ? 30 : 90,
    tempo: null,
    notes: '',
    sets: Array.from({ length: sets }, () => ({ ...first })),
  };
}

/** Name in the UI language, the other language as a fallback. */
export function snapshotName(row, lang) {
  const n = row?.nameSnapshot || {};
  return (lang === 'ar' ? n.ar || n.en : n.en || n.ar) || '';
}

/** ExerciseImage's { url, auth } for a stored thumbnail. A gym's own uploads need the signed-in session. */
export function thumbImage(url) {
  if (!url) return null;
  return { url, auth: /^\/api\/exercises\/custom\//.test(url) };
}

/** Moves list[index] by delta (-1 up, +1 down). Out of range: the same list. */
export function moveItem(list, index, delta) {
  const to = index + delta;
  if (index < 0 || index >= list.length || to < 0 || to >= list.length) return list;
  const next = [...list];
  const [item] = next.splice(index, 1);
  next.splice(to, 0, item);
  return next;
}

export function replaceAt(list, index, value) {
  return list.map((item, i) => (i === index ? value : item));
}

export function removeAt(list, index) {
  return list.filter((_, i) => i !== index);
}

/** A copy of a day with a new key and the given name; exercise rows lose their ids. */
export function copyDay(day, days, name) {
  return {
    ...day,
    key: newDayKey(days),
    name,
    weekdays: [],
    exercises: (day.exercises || []).map(({ id: _id, ...row }) => ({ ...row, sets: (row.sets || []).map((s) => ({ ...s })) })),
  };
}

export function toggleWeekday(weekdays = [], day) {
  return weekdays.includes(day) ? weekdays.filter((d) => d !== day) : [...weekdays, day].sort((a, b) => a - b);
}

/** The first superset letter no exercise of the day uses. */
export function nextSupersetLetter(exercises = []) {
  const used = new Set(exercises.map((e) => e.supersetGroup).filter(Boolean));
  return [...LETTERS].find((l) => !used.has(l)) || null;
}

/**
 * Exercises grouped for display: consecutive rows with the same superset letter form one group.
 * @returns {{ group: string|null, indexes: number[] }[]}
 */
export function supersetBlocks(exercises = []) {
  const blocks = [];
  exercises.forEach((e, i) => {
    const last = blocks[blocks.length - 1];
    if (e.supersetGroup && last && last.group === e.supersetGroup) last.indexes.push(i);
    else blocks.push({ group: e.supersetGroup || null, indexes: [i] });
  });
  return blocks;
}

const cleanText = (v) => {
  const s = typeof v === 'string' ? v.trim() : v;
  return s ? s : null;
};

/** The PATCH body for a draft: only what the coach sets; the backend fills the snapshots. */
export function draftPayload(draft) {
  return {
    goal: draft?.goal || 'general',
    days: (draft?.days || []).map((day) => ({
      key: day.key,
      name: (day.name || '').trim(),
      weekdays: [...(day.weekdays || [])],
      notes: (day.notes || '').trim(),
      exercises: (day.exercises || []).map((row) => ({
        exerciseKind: row.exerciseKind,
        exerciseId: row.exerciseId,
        equipmentId: row.equipmentId || null,
        equipmentLabel: cleanText(row.equipmentLabel),
        supersetGroup: cleanText(row.supersetGroup)?.toUpperCase() || null,
        restSec: toNumber(row.restSec),
        tempo: cleanText(row.tempo),
        notes: (row.notes || '').trim(),
        sets: (row.sets || []).map((s) => ({
          type: s.type || 'working',
          reps: toNumber(s.reps),
          repsMax: toNumber(s.repsMax),
          durationSec: toNumber(s.durationSec),
          distanceM: toNumber(s.distanceM),
          targetWeightKg: toNumber(s.targetWeightKg),
          targetRpe: toNumber(s.targetRpe),
        })),
      })),
    })),
  };
}

/** True when the two drafts would save differently. */
export function draftsDiffer(a, b) {
  return JSON.stringify(draftPayload(a)) !== JSON.stringify(draftPayload(b));
}

/**
 * Problems that stop a save, as codes the page turns into messages:
 *   { code: 'too_many_days' } | { code: 'day_name', day } | { code: 'too_many_exercises', day }
 *   | { code: 'too_many_sets', day, exercise } | { code: 'rep_range', day, exercise, set }
 *   | { code: 'rpe', day, exercise, set } | { code: 'superset', day, exercise }
 * `day`, `exercise` and `set` are 0-based indexes.
 */
export function draftProblems(draft) {
  const problems = [];
  const days = draft?.days || [];
  if (days.length > LIMITS.days) problems.push({ code: 'too_many_days' });
  days.forEach((d, day) => {
    if (!(d.name || '').trim()) problems.push({ code: 'day_name', day });
    const exercises = d.exercises || [];
    if (exercises.length > LIMITS.exercisesPerDay) problems.push({ code: 'too_many_exercises', day });
    exercises.forEach((row, exercise) => {
      if ((row.sets || []).length > LIMITS.setsPerExercise) problems.push({ code: 'too_many_sets', day, exercise });
      if (row.supersetGroup && !/^[A-Za-z]{1,3}$/.test(String(row.supersetGroup).trim())) problems.push({ code: 'superset', day, exercise });
      (row.sets || []).forEach((s, set) => {
        const reps = toNumber(s.reps);
        const repsMax = toNumber(s.repsMax);
        if (reps != null && repsMax != null && repsMax < reps) problems.push({ code: 'rep_range', day, exercise, set });
        const rpe = toNumber(s.targetRpe);
        if (rpe != null && (rpe < 1 || rpe > 10)) problems.push({ code: 'rpe', day, exercise, set });
      });
    });
  });
  return problems;
}

/** "8", "8–12", or '' for a set's reps. */
export function repsText(set) {
  const reps = toNumber(set?.reps);
  const max = toNumber(set?.repsMax);
  if (reps == null) return max == null ? '' : String(max);
  return max != null && max !== reps ? `${reps}–${max}` : String(reps);
}

/** Total working (non-warm-up) sets in a day. */
export function workingSetCount(day) {
  return (day?.exercises || []).reduce((n, row) => n + (row.sets || []).filter((s) => s.type !== 'warmup').length, 0);
}

/** yyyy-mm-dd for a date input, from an ISO date or Date; '' when empty. */
export function dateInputValue(value) {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
