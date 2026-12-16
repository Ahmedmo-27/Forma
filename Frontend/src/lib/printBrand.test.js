import { describe, it, expect } from 'vitest';
import { INK, brandHeaderHtml, printColor, printLook, printPalette } from './printBrand';

describe('print brand', () => {
  it('uses the gym color, skipping ones too pale to see on paper', () => {
    expect(printColor({ primary: '#b91c1c', navbar: '#7f1d1d' })).toBe('#B91C1C');
    expect(printColor({ primary: '#fde68a', navbar: '#7f1d1d' })).toBe('#7F1D1D');
    expect(printColor({ primary: '#fde68a', navbar: '#fde68a', accent: '#fcd34d', secondary: '#ffffff' })).toBe(INK);
    expect(printColor(null)).toBe('#142843');
  });

  it('keeps the gym\'s own colors for decoration, even pale ones, without repeats', () => {
    expect(printPalette({ primary: '#fcd34d', secondary: '#ea580c', accent: '#fcd34d' })).toEqual(['#FCD34D', '#EA580C']);
    expect(printPalette({ primary: '#ffffff', secondary: '#ea580c', accent: '#ffffff' })).toEqual(['#EA580C']);
  });

  it('leaves no gym color in the black-and-white version', () => {
    const brand = { name: 'Gym', logoUrl: '/l.png', color: '#B91C1C', palette: ['#B91C1C', '#F97316'] };
    const html = (inColor) => JSON.stringify(printLook(brand, inColor)) + brandHeaderHtml(brand, printLook(brand, inColor));
    expect(html(true)).toMatch(/B91C1C.*F97316/s);
    expect(html(false)).not.toMatch(/B91C1C|F97316/);
    expect(html(false)).toContain('grayscale(1)');
  });

  it('escapes the gym name in the header', () => {
    const html = brandHeaderHtml({ name: '<b>Gym</b>', logoUrl: '' }, printLook({ color: '#B91C1C', palette: ['#B91C1C'] }, true));
    expect(html).toContain('&lt;b&gt;Gym&lt;/b&gt;');
    expect(html).not.toContain('<img');
  });
});
