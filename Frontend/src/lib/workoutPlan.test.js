import { describe, it, expect } from 'vitest';
import {
  LIMITS, toNumber, newDayKey, defaultSet, exerciseFromLibrary, snapshotName, thumbImage, moveItem, copyDay,
  toggleWeekday, nextSupersetLetter, supersetBlocks, draftPayload, draftsDiffer, draftProblems, repsText,
  workingSetCount, dateInputValue,
} from './workoutPlan';

const libraryExercise = {
  id: 'e1', kind: 'reference', name: { en: 'Bench press', ar: 'بنش برس' }, primaryMuscle: 'chest',
  trackingType: 'reps_weight', thumbnail: { url: 'https://cdn/x.jpg', auth: false },
};

describe('workout plan helpers', () => {
  it('reads numbers from inputs', () => {
    expect(toNumber('')).toBe(null);
    expect(toNumber('12')).toBe(12);
    expect(toNumber('1.5')).toBe(1.5);
    expect(toNumber('abc')).toBe(null);
    expect(toNumber(0)).toBe(0);
  });

  it('makes day keys the plan does not use yet', () => {
    const values = [0, 0, 0.5];
    const random = () => values.shift();
    expect(newDayKey([{ key: 'd00000000' }], random)).toBe('d7fffffff');
    expect(newDayKey([])).toMatch(/^d[0-9a-f]{8}$/);
  });

  it('builds a row from a library exercise with three sets that suit its tracking type', () => {
    const row = exerciseFromLibrary(libraryExercise);
    expect(row).toMatchObject({ exerciseKind: 'reference', exerciseId: 'e1', primaryMuscle: 'chest', thumbnailUrl: 'https://cdn/x.jpg', restSec: 90 });
    expect(row.sets).toHaveLength(3);
    expect(row.sets[0]).toEqual({ type: 'working', reps: 10, targetWeightKg: null });
    expect(row.sets[0]).not.toBe(row.sets[1]);
    expect(exerciseFromLibrary({ ...libraryExercise, trackingType: 'time' }).sets[0]).toEqual({ type: 'working', durationSec: 60 });
    expect(defaultSet('reps', { type: 'dropset', reps: 6 })).toEqual({ type: 'dropset', reps: 6 });
  });

  it('shows the name in the UI language, falling back to the other one', () => {
    expect(snapshotName({ nameSnapshot: { en: 'Bench press', ar: 'بنش برس' } }, 'ar')).toBe('بنش برس');
    expect(snapshotName({ nameSnapshot: { en: 'Bench press', ar: null } }, 'ar')).toBe('Bench press');
    expect(snapshotName({ nameSnapshot: { en: null, ar: 'بلانك' } }, 'en')).toBe('بلانك');
  });

  it('marks a gym upload as needing the session', () => {
    expect(thumbImage('/api/exercises/custom/1/images/a.jpg')).toEqual({ url: '/api/exercises/custom/1/images/a.jpg', auth: true });
    expect(thumbImage('https://cdn/x.jpg').auth).toBe(false);
    expect(thumbImage(null)).toBe(null);
  });

  it('moves, toggles and copies without changing the input', () => {
    const list = ['a', 'b', 'c'];
    expect(moveItem(list, 0, 1)).toEqual(['b', 'a', 'c']);
    expect(moveItem(list, 2, -1)).toEqual(['a', 'c', 'b']);
    expect(moveItem(list, 0, -1)).toBe(list);
    expect(list).toEqual(['a', 'b', 'c']);
    expect(toggleWeekday([1, 5], 3)).toEqual([1, 3, 5]);
    expect(toggleWeekday([1, 3, 5], 3)).toEqual([1, 5]);

    const day = { key: 'a', name: 'Push', weekdays: [1], exercises: [{ id: 'r1', exerciseId: 'e1', sets: [{ reps: 8 }] }] };
    const copy = copyDay(day, [day], 'Push (copy)');
    expect(copy).toMatchObject({ name: 'Push (copy)', weekdays: [] });
    expect(copy.key).not.toBe('a');
    expect(copy.exercises[0]).not.toHaveProperty('id');
    copy.exercises[0].sets[0].reps = 99;
    expect(day.exercises[0].sets[0].reps).toBe(8);
  });

  it('picks the next superset letter and groups consecutive rows', () => {
    expect(nextSupersetLetter([{ supersetGroup: 'A' }, { supersetGroup: null }])).toBe('B');
    const blocks = supersetBlocks([{ supersetGroup: 'A' }, { supersetGroup: 'A' }, {}, { supersetGroup: 'B' }]);
    expect(blocks).toEqual([{ group: 'A', indexes: [0, 1] }, { group: null, indexes: [2] }, { group: 'B', indexes: [3] }]);
  });

  it('sends only what the coach sets, with numbers and trimmed text', () => {
    const draft = {
      goal: 'strength',
      days: [{
        key: 'a', name: ' Push ', weekdays: [1], notes: '',
        exercises: [{
          ...exerciseFromLibrary(libraryExercise, { sets: 1 }), id: 'r1', supersetGroup: 'a ', tempo: ' ', restSec: '120',
          sets: [{ type: 'working', reps: '8', repsMax: '12', targetWeightKg: '', targetRpe: '8' }],
        }],
      }],
    };
    const body = draftPayload(draft);
    expect(body.days[0].name).toBe('Push');
    expect(body.days[0].exercises[0]).toEqual({
      exerciseKind: 'reference', exerciseId: 'e1', equipmentId: null, equipmentLabel: null, supersetGroup: 'A',
      restSec: 120, tempo: null, notes: '',
      sets: [{ type: 'working', reps: 8, repsMax: 12, durationSec: null, distanceM: null, targetWeightKg: null, targetRpe: 8 }],
    });
    expect(draftsDiffer(draft, { ...draft, days: [{ ...draft.days[0], name: 'Push' }] })).toBe(false);
    expect(draftsDiffer(draft, { ...draft, goal: 'general' })).toBe(true);
  });

  it('finds what would stop a save', () => {
    const ex = { exerciseKind: 'reference', exerciseId: 'e1', sets: [{ reps: 12, repsMax: 8, targetRpe: 11 }] };
    const problems = draftProblems({ days: [{ name: '', exercises: [ex, { ...ex, sets: [], supersetGroup: 'A1' }] }] });
    expect(problems.map((p) => p.code)).toEqual(['day_name', 'rep_range', 'rpe', 'superset']);
    const many = draftProblems({
      days: Array.from({ length: LIMITS.days + 1 }, () => ({
        name: 'D', exercises: Array.from({ length: LIMITS.exercisesPerDay + 1 }, () => ({ sets: Array.from({ length: LIMITS.setsPerExercise + 1 }, () => ({})) })),
      })),
    });
    expect(many[0]).toEqual({ code: 'too_many_days' });
    expect(many.some((p) => p.code === 'too_many_exercises')).toBe(true);
    expect(many.some((p) => p.code === 'too_many_sets')).toBe(true);
    expect(draftProblems({ days: [{ name: 'A', exercises: [{ sets: [{ reps: 8, repsMax: 12 }] }] }] })).toEqual([]);
  });

  it('formats reps, counts working sets and fills date inputs', () => {
    expect(repsText({ reps: 8, repsMax: 12 })).toBe('8–12');
    expect(repsText({ reps: 10 })).toBe('10');
    expect(repsText({})).toBe('');
    expect(workingSetCount({ exercises: [{ sets: [{ type: 'warmup' }, { type: 'working' }] }, { sets: [{ type: 'dropset' }] }] })).toBe(2);
    expect(dateInputValue(new Date(2026, 11, 1))).toBe('2026-12-01');
    expect(dateInputValue(null)).toBe('');
    expect(dateInputValue('nope')).toBe('');
  });
});
