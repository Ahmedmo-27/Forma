import { describe, it, expect } from 'vitest';
import { toCairoInputValue, fromCairoInputValue } from './cairoTime';

describe('cairoTime', () => {
  it('shows an instant in Cairo time', () => {
    // Cairo is UTC+2 in winter.
    expect(toCairoInputValue('2026-12-13T08:30:00Z')).toBe('2026-12-13T10:30');
  });

  it('reads the input back as Cairo time (winter and summer offsets)', () => {
    expect(fromCairoInputValue('2026-12-13T10:30').toISOString()).toBe('2026-12-13T08:30:00.000Z');
    // Summer time, UTC+3.
    expect(fromCairoInputValue('2026-07-01T10:30').toISOString()).toBe('2026-07-01T07:30:00.000Z');
  });

  it('round-trips and rejects junk', () => {
    expect(toCairoInputValue(fromCairoInputValue('2026-03-05T23:15'))).toBe('2026-03-05T23:15');
    expect(fromCairoInputValue('')).toBeNull();
    expect(toCairoInputValue('nope')).toBe('');
  });
});
