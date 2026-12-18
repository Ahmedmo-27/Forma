import { describe, expect, it } from 'vitest';
import { fitSize, readyForUpload, renamed, shrinkImage } from './shrinkImage.js';

const MB = 1024 * 1024;
const fakeFile = (name, type, size) => new File([new Uint8Array(size)], name, { type });
const encoder = (size, type) => async (_file, _edge, outType) => new Blob([new Uint8Array(size)], { type: type || outType });

describe('shrinkImage', () => {
  it('sends a smaller copy with the matching extension', async () => {
    const out = await shrinkImage(fakeFile('IMG_1.HEIC.jpeg', 'image/jpeg', 6 * MB), { encode: encoder(500_000) });
    expect(out.name).toBe('IMG_1.HEIC.jpg');
    expect(out.type).toBe('image/jpeg');
    expect(out.size).toBe(500_000);

    const logo = await shrinkImage(fakeFile('logo.png', 'image/png', 2 * MB), { encode: encoder(300_000) });
    expect(logo.name).toBe('logo.webp');
  });

  it('keeps the original when shrinking is not possible or not worth it', async () => {
    const pdf = fakeFile('scan.pdf', 'application/pdf', 8 * MB);
    expect(await shrinkImage(pdf, { encode: encoder(1) })).toBe(pdf);
    const svg = fakeFile('logo.svg', 'image/svg+xml', 1 * MB);
    expect(await shrinkImage(svg, { encode: encoder(1) })).toBe(svg);
    const small = fakeFile('a.jpg', 'image/jpeg', 100_000);
    expect(await shrinkImage(small, { encode: encoder(1) })).toBe(small);

    const big = fakeFile('b.jpg', 'image/jpeg', 1 * MB);
    expect(await shrinkImage(big, { encode: encoder(2 * MB) })).toBe(big); // bigger result
    expect(await shrinkImage(big, { encode: encoder(10, 'image/png') })).toBe(big); // browser wrote another type
    expect(await shrinkImage(big, { encode: async () => { throw new Error('cannot decode'); } })).toBe(big);
  });

  it('fits the long side and never enlarges', () => {
    expect(fitSize(4000, 3000, 1600)).toEqual({ width: 1600, height: 1200 });
    expect(fitSize(800, 600, 1600)).toEqual({ width: 800, height: 600 });
    expect(renamed('photo', '.jpg')).toBe('photo.jpg');
  });
});

describe('readyForUpload', () => {
  it('refuses a file that is too big or of the wrong type before anything is sent', async () => {
    expect((await readyForUpload(fakeFile('a.jpg', 'image/jpeg', 16 * MB), 'photo')).error).toMatch(/15/);
    expect((await readyForUpload(fakeFile('a.pdf', 'application/pdf', MB), 'photo')).error).toBeTruthy();
    const pdf = fakeFile('scan.pdf', 'application/pdf', MB);
    expect(await readyForUpload(pdf, 'document')).toEqual({ file: pdf });
  });
});

