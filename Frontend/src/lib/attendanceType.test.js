import { describe, it, expect } from 'vitest';
import { attendanceTypeOf } from './memberDetailColumns';

describe('attendanceTypeOf', () => {
  const of = (text) => attendanceTypeOf({ text });
  it('reads each kind of check-in from its log text', () => {
    expect(of('Member checked in')).toEqual({ type: 'Gym', detail: '' });
    expect(of('Member checked in · class · Boxing')).toEqual({ type: 'Class', detail: 'Boxing' });
    expect(of('Member checked in · session · Yoga')).toEqual({ type: 'Session', detail: 'Yoga' });
    expect(of('Member checked in · swimming')).toEqual({ type: 'Swimming', detail: '' });
    expect(of('Session drop-in · Yoga · 150')).toEqual({ type: 'Drop-in', detail: 'Yoga' });
    expect(of('Open gym drop-in · 100 · cash')).toEqual({ type: 'Drop-in', detail: '' });
    expect(of(undefined)).toEqual({ type: 'Gym', detail: '' });
  });
});
