import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { describe, expect, it } from 'vitest';
import { memberLookupId } from './memberLookupId';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function sourceFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return /\.(js|jsx)$/.test(entry.name) && !/\.test\./.test(entry.name) ? [full] : [];
  });
}

describe('memberLookupId', () => {
  it('names a member by system id with the S prefix the server reads as system id only', () => {
    expect(memberLookupId({ systemId: 520, memberId: 610, _id: 'abc' })).toBe('S520');
    expect(memberLookupId({ systemId: '520' })).toBe('S520');
  });

  it('falls back to the database id, then the member id', () => {
    expect(memberLookupId({ _id: '64b000000000000000000001' })).toBe('64b000000000000000000001');
    expect(memberLookupId({ systemId: '64b000000000000000000001' })).toBe('64b000000000000000000001');
    expect(memberLookupId({ memberId: 610 })).toBe('M610');
    expect(memberLookupId(null)).toBe('');
  });

  it('reads a bare number from a profile link as a system id', () => {
    expect(memberLookupId('520')).toBe('S520');
    expect(memberLookupId('S520')).toBe('S520');
    expect(memberLookupId('64b000000000000000000001')).toBe('64b000000000000000000001');
  });

  it('is used wherever the app sends a member to the server', () => {
    const endpoints = fs.readFileSync(path.join(SRC, 'api/endpoints.js'), 'utf8');
    const names = [...endpoints.matchAll(/^export const (\w+)/gm)].map((match) => match[1]);
    const call = new RegExp(`\\b(${names.join('|')})\\(\\s*[A-Za-z_$][\\w$.?]*systemId\\b`);
    const offenders = sourceFiles(SRC)
      .filter((file) => !file.endsWith(path.join('api', 'endpoints.js')))
      .flatMap((file) => fs.readFileSync(file, 'utf8').split('\n')
        .map((line, index) => (call.test(line) ? `${path.relative(SRC, file)}:${index + 1}` : null))
        .filter(Boolean));
    expect(offenders, 'Send memberLookupId(member): a bare system id can match another member').toEqual([]);
  });
});
