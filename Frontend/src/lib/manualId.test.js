import { describe, it, expect } from 'vitest';
import { parseManualId } from './manualId';

describe('parseManualId', () => {
  it('treats blank as automatic', () => {
    expect(parseManualId('')).toEqual({ value: null, valid: true });
    expect(parseManualId('   ')).toEqual({ value: null, valid: true });
    expect(parseManualId(undefined)).toEqual({ value: null, valid: true });
  });

  it('accepts plain and prefixed numbers, including below 500', () => {
    expect(parseManualId('120')).toEqual({ value: 120, valid: true });
    expect(parseManualId('S42', 'S')).toEqual({ value: 42, valid: true });
    expect(parseManualId('m 812', 'M')).toEqual({ value: 812, valid: true });
  });

  it('rejects anything that is not a positive whole number', () => {
    for (const bad of ['abc', '0', '-3', '12.5', '012', '123456789', 'S12']) {
      expect(parseManualId(bad).valid, bad).toBe(false);
    }
  });
});
