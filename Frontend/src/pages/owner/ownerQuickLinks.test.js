import { describe, expect, it } from 'vitest';
import { EXPECTED_KEYS } from '../../../../Backend/src/tests/roles/expectedAccess.js';
import { guardForPath } from '../../lib/canSeeRoute.js';
import {
  OWNER_QUICK_LINK_DEFS,
  canShowOwnerQuickLink,
  visibleOwnerQuickLinks,
} from './ownerQuickLinks.js';

const owner = { role: 'Owner', access: EXPECTED_KEYS.Owner };
const allFeatures = () => true;
const noFeatures = () => false;

describe('owner quick links', () => {
  it('every link maps to a guarded route with a plan feature', () => {
    for (const link of OWNER_QUICK_LINK_DEFS) {
      const guard = guardForPath(link.to);
      expect(guard, link.to).toBeTruthy();
      expect(guard.feature, link.to).toBeTruthy();
    }
  });

  it('shows every link when the owner has full access and the plan unlocks all modules', () => {
    const visible = visibleOwnerQuickLinks(owner, allFeatures);
    expect(visible.map((l) => l.key)).toEqual(OWNER_QUICK_LINK_DEFS.map((l) => l.key));
  });

  it('hides every link when the plan has no modules', () => {
    expect(visibleOwnerQuickLinks(owner, noFeatures)).toEqual([]);
  });

  it('hides a link when the access key is revoked even if the plan allows the page', () => {
    const revoked = {
      role: 'Owner',
      access: EXPECTED_KEYS.Owner.filter((key) => !key.startsWith('packages')),
    };
    expect(canShowOwnerQuickLink(revoked, allFeatures, OWNER_QUICK_LINK_DEFS.find((l) => l.key === 'packages'))).toBe(false);
    expect(canShowOwnerQuickLink(owner, allFeatures, OWNER_QUICK_LINK_DEFS.find((l) => l.key === 'packages'))).toBe(true);
  });

  it('hides a link when the plan lacks its feature even if the person has access', () => {
    const withoutPackages = (key) => key !== 'packages';
    expect(canShowOwnerQuickLink(owner, withoutPackages, OWNER_QUICK_LINK_DEFS.find((l) => l.key === 'packages'))).toBe(false);
  });

  it('does not show Transfer just because the person can open Members / Tasks', () => {
    const membersOnly = { role: 'Owner', access: ['members', 'owner_dashboard'] };
    const transfer = OWNER_QUICK_LINK_DEFS.find((l) => l.key === 'transfer');
    expect(canShowOwnerQuickLink(membersOnly, allFeatures, transfer)).toBe(false);
    expect(canShowOwnerQuickLink(
      { role: 'Owner', access: ['transfer'] },
      (key) => key === 'tasks',
      transfer,
    )).toBe(true);
  });

  it('hides Executive Summary without business_intelligence even for owners with reports', () => {
    const executive = OWNER_QUICK_LINK_DEFS.find((l) => l.key === 'executive');
    expect(canShowOwnerQuickLink(owner, (key) => key !== 'business_intelligence', executive)).toBe(false);
    expect(canShowOwnerQuickLink(owner, (key) => key === 'business_intelligence', executive)).toBe(true);
  });

  it('hides Role Access without access_control plan feature', () => {
    const roleAccess = OWNER_QUICK_LINK_DEFS.find((l) => l.key === 'role_access');
    expect(canShowOwnerQuickLink(owner, (key) => key !== 'access_control', roleAccess)).toBe(false);
  });
});
