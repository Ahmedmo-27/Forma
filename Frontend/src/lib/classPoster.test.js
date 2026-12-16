import { describe, it, expect } from 'vitest';
import { jpegToPdf } from './classPoster';

describe('class poster', () => {
  it('writes a PDF whose xref points at every object', () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0x00, 0x80, 0xff, 0xd9]);
    const text = Buffer.from(jpegToPdf(jpeg, 10, 20)).toString('latin1');
    const xref = Number(text.match(/startxref\n(\d+)/)[1]);
    expect(text.slice(xref, xref + 4)).toBe('xref');
    const offsets = [...text.slice(xref).matchAll(/(\d{10}) 00000 n/g)].map((m) => Number(m[1]));
    expect(offsets).toHaveLength(5);
    offsets.forEach((at, i) => expect(text.slice(at).startsWith(`${i + 1} 0 obj`)).toBe(true));
    expect(text).toContain(Buffer.from(jpeg).toString('latin1'));
  });
});
