import { describe, expect, test } from 'vitest';
import {
  durationToMonths,
  formatPackageDuration,
  isValidPackageDuration,
  packageDurationLabel,
} from './packageDuration';

describe('packageDuration', () => {
  test('parses legacy and free-form month strings', () => {
    expect(durationToMonths('1 month')).toBe(1);
    expect(durationToMonths('1 year')).toBe(12);
    expect(durationToMonths('7 months')).toBe(7);
    expect(durationToMonths('bad')).toBeNull();
  });

  test('formats and validates', () => {
    expect(formatPackageDuration(1)).toBe('1 month');
    expect(formatPackageDuration(9)).toBe('9 months');
    expect(isValidPackageDuration('9 months')).toBe(true);
    expect(isValidPackageDuration('121 months')).toBe(false);
  });

  test('labels via translator', () => {
    const t = (key, vars) => (vars?.count != null ? key.replace('{count}', String(vars.count)) : key);
    expect(packageDurationLabel(t, '1 month')).toBe('1 month');
    expect(packageDurationLabel(t, '4 months')).toBe('4 months');
    expect(packageDurationLabel(t, '1 year')).toBe('12 months');
  });
});
