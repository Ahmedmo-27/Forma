import { describe, it, expect } from 'vitest';
import { memberPortalTabIds, viewerOf } from './memberPortalTabs';

describe('memberPortalTabIds', () => {
  it('gives members overview, visits and account', () => {
    expect(memberPortalTabIds({ member: { viewer: 'member' }, appConfig: { modules: {} } }))
      .toEqual(['overview', 'visits', 'account']);
  });

  it('hides visits from guests', () => {
    const data = { member: { viewer: 'guest' }, appConfig: { viewer: 'guest', modules: {} } };
    expect(viewerOf(data)).toBe('guest');
    expect(memberPortalTabIds(data)).toEqual(['overview', 'account']);
  });

  it('treats a missing payload as a member with no extra modules', () => {
    expect(memberPortalTabIds(null)).toEqual(['overview', 'visits', 'account']);
  });

  it('adds Shop and Schedule when the catalog is on', () => {
    const data = { member: { viewer: 'member' }, appConfig: { modules: { catalog: true }, catalog: { hasSchedule: true } } };
    expect(memberPortalTabIds(data)).toEqual(['overview', 'shop', 'schedule', 'visits', 'account']);
  });

  it('gives guests the catalog too', () => {
    const data = { member: { viewer: 'guest' }, appConfig: { viewer: 'guest', modules: { catalog: true }, catalog: { hasSchedule: true } } };
    expect(memberPortalTabIds(data)).toEqual(['overview', 'shop', 'schedule', 'account']);
  });

  it('skips Schedule for gyms without classes', () => {
    const data = { member: { viewer: 'member' }, appConfig: { modules: { catalog: true }, catalog: { hasSchedule: false } } };
    expect(memberPortalTabIds(data)).toEqual(['overview', 'shop', 'visits', 'account']);
  });

  it('adds no tab for a module whose screen has not shipped', () => {
    const data = { member: { viewer: 'member' }, appConfig: { modules: { booking: true, requests: true } } };
    expect(memberPortalTabIds(data)).toEqual(['overview', 'visits', 'account']);
  });
});
