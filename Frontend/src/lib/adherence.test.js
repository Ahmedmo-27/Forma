import { describe, it, expect } from 'vitest';
import {
  pctText, pctTone, signedKg, sortRows, filterRows, summarize, daysBetween, barLayout, weightLayout, flagTone, exerciseProgress,
} from './adherence';

const rows = [
  { name: 'Mona', memberCode: 12, workout: { adherencePct: 0.4, setsPct: 0.5 }, nutrition: { adherencePct: 0.9 }, flags: ['low_adherence_14d'], lastActivity: '2026-12-09', weight: { deltaKg: -1 }, streaks: { workout: { current: 1 }, nutrition: { current: 4 } } },
  { name: 'karim', memberCode: 7, workout: { adherencePct: null }, nutrition: { adherencePct: 0.2 }, flags: ['no_logs_4d', 'low_adherence_14d'], lastActivity: null, weight: { deltaKg: null }, streaks: { workout: { current: 0 }, nutrition: { current: 0 } } },
  { name: 'Ali', memberCode: 3, workout: { adherencePct: 1 }, nutrition: { adherencePct: null }, flags: [], lastActivity: '2026-12-10', weight: { deltaKg: 0.4 }, streaks: { workout: { current: 6 }, nutrition: { current: 0 } } },
];
const names = (list) => list.map((r) => r.name);

describe('formatting', () => {
  it('formats ratios and weight deltas', () => {
    expect(pctText(0.734)).toBe('73%');
    expect(pctText(null)).toBe('—');
    expect(pctText(undefined)).toBe('—');
    expect(signedKg(1.24)).toBe('+1.2');
    expect(signedKg(-0.76)).toBe('-0.8');
    expect(signedKg(0.01)).toBe('0');
    expect(signedKg(null)).toBeNull();
  });

  it('picks colours by threshold', () => {
    expect(pctTone(0.8)).toBe('var(--green)');
    expect(pctTone(0.5)).toBe('var(--amber)');
    expect(pctTone(0.1)).toBe('var(--red)');
    expect(pctTone(null)).toBe('var(--t4)');
    expect(flagTone('no_logs_4d')).toBe('var(--red)');
  });
});

describe('sortRows', () => {
  it('sorts by flags, most first, ties by name', () => {
    expect(names(sortRows(rows, 'flags', 'desc'))).toEqual(['karim', 'Mona', 'Ali']);
  });

  it('keeps missing values last in both directions', () => {
    expect(names(sortRows(rows, 'workout', 'asc'))).toEqual(['Mona', 'Ali', 'karim']);
    expect(names(sortRows(rows, 'workout', 'desc'))).toEqual(['Ali', 'Mona', 'karim']);
    expect(names(sortRows(rows, 'lastActivity', 'desc'))).toEqual(['Ali', 'Mona', 'karim']);
  });

  it('sorts names case-insensitively and does not mutate', () => {
    const copy = [...rows];
    expect(names(sortRows(rows, 'name', 'asc'))).toEqual(['Ali', 'karim', 'Mona']);
    expect(rows).toEqual(copy);
  });

  it('sorts by the better current streak', () => {
    expect(names(sortRows(rows, 'streak', 'desc'))).toEqual(['Ali', 'Mona', 'karim']);
  });
});

describe('filter and summary', () => {
  it('filters by name or member number', () => {
    expect(names(filterRows(rows, 'mo'))).toEqual(['Mona']);
    expect(names(filterRows(rows, '7'))).toEqual(['karim']);
    expect(filterRows(rows, '  ')).toHaveLength(3);
  });

  it('averages only measured values', () => {
    const s = summarize(rows);
    expect(s).toMatchObject({ clients: 3, flagged: 2 });
    expect(s.workout).toBeCloseTo(0.7);
    expect(s.nutrition).toBeCloseTo(0.55);
    expect(summarize([])).toEqual({ clients: 0, flagged: 0, workout: null, nutrition: null });
  });
});

describe('exerciseProgress', () => {
  const set = (target, logged = {}) => ({ target, done: false, actualReps: null, actualWeightKg: null, ...logged });
  const workout = (date, ...exercises) => ({ date, exercises: exercises.map(([exerciseId, ...sets]) => ({ exerciseId, nameSnapshot: { en: exerciseId }, sets })) });
  const values = (list) => list.map((e) => [e.id, e.unit, e.points.map((p) => [p.id, p.v])]);

  it('takes the best working set per workout, oldest first', () => {
    const work = { type: 'working', reps: 8, targetWeightKg: 40 };
    const res = exerciseProgress([
      workout('2026-12-09', ['bench', set({ type: 'warmup' }, { done: true, actualWeightKg: 90 }), set(work, { actualWeightKg: 45 }), set(work, { done: true, actualWeightKg: 42 })]),
      workout('2026-12-05', ['pullup', set({ reps: 8 }, { done: true, actualReps: 11 })], ['bench', set(work)]),
      workout('2026-12-02', ['bench', set(work, { done: true })], [null, set(null, { done: true, actualWeightKg: 70 })]),
    ]);
    expect(values(res)).toEqual([
      ['bench', 'kg', [['2026-12-02', 40], ['2026-12-09', 45]]],
      ['pullup', 'reps', [['2026-12-05', 11]]],
    ]);
  });

  it('is empty without logged sets', () => {
    expect(exerciseProgress(undefined)).toEqual([]);
    expect(exerciseProgress([workout('2026-12-02', ['bench', set({ targetWeightKg: 40 })])])).toEqual([]);
  });
});

describe('chart layout', () => {
  it('counts days between calendar days', () => {
    expect(daysBetween('2026-11-28', '2026-12-02')).toBe(4);
    expect(daysBetween(null, '2026-12-02')).toBeNull();
  });

  it('lays out bars, clamping values and leaving gaps for null', () => {
    const bars = barLayout([{ date: 'a', w: 0.5 }, { date: 'b', w: null }, { date: 'c', w: 2 }], 'w', { width: 300, height: 100 });
    expect(bars.map((b) => b.height)).toEqual([50, 0, 100]);
    expect(bars[1].value).toBeNull();
    expect(bars[2].x).toBeGreaterThan(bars[1].x);
  });

  it('lays out weight points over the period', () => {
    const layout = weightLayout([{ date: '2026-12-01', weightKg: 90 }, { date: '2026-12-11', weightKg: 88 }], '2026-12-01', '2026-12-11', { width: 100, height: 50, pad: 0 });
    expect(layout.points[0]).toMatchObject({ x: 0, y: 0 });
    expect(layout.points[1]).toMatchObject({ x: 100, y: 50 });
    expect(weightLayout([], '2026-12-01', '2026-12-11')).toBeNull();
    const flat = weightLayout([{ date: '2026-12-01', weightKg: 80 }], '2026-12-01', '2026-12-11');
    expect(flat.max - flat.min).toBe(1);
  });
});
