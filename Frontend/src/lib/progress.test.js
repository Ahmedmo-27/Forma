import { describe, it, expect } from 'vitest';
import {
  emptyMeasurementForm, measurementToForm, validateMeasurementForm, formToPayload,
  formatDelta, deltaTone, chartSeries, chartGeometry, memberPtState,
} from './progress';

const day = (offset) => new Date(Date.now() + offset * 86400000);

describe('measurement form', () => {
  it('requires the date and weight and checks ranges', () => {
    const form = emptyMeasurementForm();
    expect(validateMeasurementForm(form)).toMatchObject({ weightKg: 'Weight is required' });
    expect(validateMeasurementForm({ ...form, weightKg: '80', bodyFatPct: '95' })).toEqual({ bodyFatPct: 'Out of range' });
    expect(validateMeasurementForm({ ...form, weightKg: '80', measuredAt: '' })).toHaveProperty('measuredAt');
    expect(validateMeasurementForm({ ...form, weightKg: '80', circumferences: { waist: '-3' } })).toHaveProperty(['circumferences.waist']);
    expect(validateMeasurementForm({ ...form, weightKg: '80,5' })).toEqual({});
  });

  it('builds the request body with numbers, nulls and nested groups', () => {
    const form = { ...emptyMeasurementForm(), measuredAt: '2026-11-02', weightKg: '82.4', bodyFatPct: '', segmentalLean: { trunk: '25' }, coachComment: ' ok ' };
    const body = formToPayload(form);
    expect(body.weightKg).toBe(82.4);
    expect(body.bodyFatPct).toBeNull();
    expect(body.segmentalLean).toMatchObject({ trunk: 25, leftArm: null });
    expect(body.circumferences).toBeNull();
    expect(body).not.toHaveProperty('coachComment');
    expect(formToPayload(form, { includeComment: true }).coachComment).toBe('ok');
    expect(new Date(body.measuredAt).getDate()).toBe(2);
  });

  it('round-trips an entry into the form', () => {
    const form = measurementToForm({ measuredAt: '2026-11-02T12:00:00', weightKg: 80, bodyFatPct: null, circumferences: { waist: 90 } });
    expect(form).toMatchObject({ measuredAt: '2026-11-02', weightKg: '80', bodyFatPct: '' });
    expect(form.circumferences.waist).toBe('90');
  });
});

describe('deltas', () => {
  it('formats signed deltas', () => {
    expect(formatDelta(1.234)).toBe('+1.2');
    expect(formatDelta(-0.5)).toBe('-0.5');
    expect(formatDelta(0.01)).toBe('0');
    expect(formatDelta(null)).toBe('');
  });

  it('colours by which direction is progress', () => {
    expect(deltaTone('bodyFatPct', -1)).toBe('good');
    expect(deltaTone('skeletalMuscleMassKg', -1)).toBe('bad');
    expect(deltaTone('weightKg', -1)).toBe('neutral');
  });
});

describe('chart geometry', () => {
  const measurements = [
    { id: 'b', measuredAt: '2026-02-10T10:00:00', weightKg: 88 },
    { id: 'a', measuredAt: '2026-01-10T10:00:00', weightKg: 90 },
    { id: 'c', measuredAt: '2026-03-10T10:00:00', weightKg: null },
  ];

  it('sorts points and skips missing values', () => {
    expect(chartSeries(measurements, 'weightKg').map((p) => p.id)).toEqual(['a', 'b']);
  });

  it('shades PT periods that overlap the readings and widens the axis to them', () => {
    const series = chartSeries(measurements, 'weightKg');
    const periods = [
      { id: 'p1', startDate: '2026-01-01', endDate: '2026-01-31', active: false },
      { id: 'p2', startDate: '2026-02-01', endDate: '2026-02-28', active: true },
      { id: 'old', startDate: '2024-01-01', endDate: '2024-01-31' },
    ];
    const geo = chartGeometry(series, periods, { width: 600, height: 200 });
    expect(geo.bands.map((b) => b.id)).toEqual(['p1', 'p2']);
    expect(geo.bands[0].x1).toBeCloseTo(geo.pad.left);
    expect(geo.bands[1].x2).toBeCloseTo(600 - geo.pad.right);
    expect(geo.points[0].y).toBeLessThan(geo.points[1].y); // 90 kg sits above 88 kg
    expect(geo.path.startsWith('M')).toBe(true);
  });

  it('returns null without readings', () => {
    expect(chartGeometry([], [])).toBeNull();
  });
});

describe('member PT state', () => {
  it('finds the active and latest periods and ignores refunds', () => {
    const member = { pt_subscriptions: [
      { startDate: day(-60), endDate: day(-30) },
      { startDate: day(-10), endDate: day(20), refunded: true },
    ] };
    const state = memberPtState(member);
    expect(state.active).toBeNull();
    expect(state.hadPt).toBe(true);
    expect(memberPtState({ pt_subscriptions: [{ startDate: day(-1), endDate: day(0) }] }).active).not.toBeNull();
    expect(memberPtState({}).hadPt).toBe(false);
  });
});
