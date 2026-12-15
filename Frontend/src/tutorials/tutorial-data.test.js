import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { EXPECTED_KEYS } from '../../../Backend/src/tests/roles/expectedAccess.js';
import AR from '../i18n/ar.js';
import { REPORT_FEATURES as GUARD_REPORT_FEATURES } from '../lib/tenantGuards.js';
import { featureKeys, guardForPath } from '../lib/canSeeRoute.js';
import { canEnterRoute } from '../lib/routeAccess.js';
import {
  REPORT_FEATURES,
  findTutorialScenario,
  resolveRoute,
  sectionsForUser,
  tutorialSections,
  visibleSteps,
} from './tutorial-data.js';
import { buildFindSteps, SCENARIO_FIND } from './tutorial-find.js';
import { scanRevealKeys, scanWalkthroughIds } from './walkthrough-target-scan.js';

const FRONTEND_SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

function allScenarios() {
  return tutorialSections.flatMap((section) => section.scenarios);
}

function scenarioIds(sections) {
  return sections.flatMap((section) => section.scenarios.map((s) => s.id)).sort();
}

function firstConcreteRoute(scenario) {
  for (const item of scenario.steps || []) {
    const route = resolveRoute(item.route, { role: 'Owner' });
    if (route && typeof route === 'string') return route;
  }
  return '';
}

function sameFeatureSet(a, b) {
  const left = new Set(featureKeys(a));
  const right = new Set(featureKeys(b));
  if (left.size !== right.size) return false;
  for (const key of left) {
    if (!right.has(key)) return false;
  }
  return true;
}

describe('tutorial guide plan gating', () => {
  it('reuses the same REPORT_FEATURES list as tenant route guards', () => {
    expect(REPORT_FEATURES).toEqual(GUARD_REPORT_FEATURES);
  });

  it('sets scenario feature to match the plan gate of its first concrete route', () => {
    const mismatches = [];
    for (const scenario of allScenarios()) {
      const route = firstConcreteRoute(scenario);
      if (!route) continue;
      const guard = guardForPath(route);
      if (!guard?.feature) continue;

      // Scenario-level gate is preferred. Step-level feature on every step for
      // that route is also fine (e.g. WhatsApp steps inside Your account).
      if (sameFeatureSet(scenario.feature, guard.feature)) continue;

      const routedSteps = (scenario.steps || []).filter((item) => {
        const stepRoute = resolveRoute(item.route, { role: 'Owner' });
        return stepRoute && guardForPath(stepRoute)?.path === guard.path;
      });
      const stepGated = routedSteps.length > 0
        && routedSteps.every((item) => sameFeatureSet(item.feature, guard.feature));
      if (stepGated) continue;

      mismatches.push({
        id: scenario.id,
        route,
        scenarioFeature: scenario.feature ?? null,
        guardFeature: guard.feature,
      });
    }
    expect(mismatches).toEqual([]);
  });

  it('hides retail, maintenance, and sales guides when those plan features are off', () => {
    const user = { role: 'Owner', access: EXPECTED_KEYS.Owner };
    const blocked = new Set(['retail', 'maintenance', 'sales_crm']);
    const hasFeature = (key) => !blocked.has(key);
    const ids = scenarioIds(sectionsForUser(user, hasFeature));

    for (const id of ['retail-pos', 'retail-products', 'retail-reports', 'maintenance', 'sales-dashboard', 'my-members']) {
      expect(ids.includes(id), id).toBe(false);
    }
    expect(findTutorialScenario('retail-pos')).toBeTruthy();
    expect(findTutorialScenario('maintenance')).toBeTruthy();
  });

  it('shows retail and maintenance guides when the plan includes them', () => {
    const user = { role: 'Owner', access: EXPECTED_KEYS.Owner };
    const hasFeature = () => true;
    const ids = scenarioIds(sectionsForUser(user, hasFeature));
    expect(ids).toEqual(expect.arrayContaining(['retail-pos', 'retail-products', 'retail-reports', 'maintenance']));
  });

  it('shows inbox guides when the inbox plan feature is on', () => {
    const user = { role: 'Owner', access: EXPECTED_KEYS.Owner };
    const ids = scenarioIds(sectionsForUser(user, () => true));
    expect(ids).toEqual(expect.arrayContaining(['inbox', 'connect-channels']));
    const blocked = scenarioIds(sectionsForUser(user, (key) => key !== 'inbox'));
    expect(blocked.includes('inbox')).toBe(false);
    expect(blocked.includes('connect-channels')).toBe(false);
  });

  it('includes fixed scenarios for roles that can open the matching routes', () => {
    const hasFeature = () => true;
    const expectId = (role, id) => {
      const ids = scenarioIds(sectionsForUser({ role, access: EXPECTED_KEYS[role] }, hasFeature));
      expect(ids, `${role}:${id}`).toContain(id);
    };
    expectId('General Manager', 'report-guests');
    expectId('Sales', 'contracts');
    expectId('Sales', 'sales-requests');
    expectId('Owner', 'coach-attendance');
    expectId('Sales Manager', 'report-imported');
  });
});

const SESSION_GUIDE_IDS = [
  'manage-sessions',
  'session-categories',
  'session-schedule',
  'drop-in-pricing',
  'drop-ins',
];

describe('tutorial session gating by tenant type', () => {
  it('hides session guides when the gym is floor-only even with all plan features', () => {
    const user = { role: 'Owner', access: EXPECTED_KEYS.Owner };
    const ids = scenarioIds(sectionsForUser(user, () => true, false));
    for (const id of SESSION_GUIDE_IDS) {
      expect(ids.includes(id), id).toBe(false);
    }
    expect(ids).toEqual(expect.arrayContaining(['packages', 'check-in']));
  });

  it('shows session guides when the gym type has sessions for allowed roles', () => {
    const user = { role: 'Owner', access: EXPECTED_KEYS.Owner };
    const ids = scenarioIds(sectionsForUser(user, () => true, true));
    expect(ids).toEqual(expect.arrayContaining(SESSION_GUIDE_IDS));
  });

  it('shows drop-ins for Receptionist when the gym has sessions but not manage-sessions', () => {
    const user = { role: 'Receptionist', access: EXPECTED_KEYS.Receptionist };
    const ids = scenarioIds(sectionsForUser(user, () => true, true));
    expect(ids).toContain('drop-ins');
    expect(ids.includes('manage-sessions')).toBe(false);
  });

  it('keeps packages and check-in for gym-only but omits session-only steps', () => {
    const user = { role: 'Owner', access: EXPECTED_KEYS.Owner };
    const packages = findTutorialScenario('packages');
    const checkIn = findTutorialScenario('check-in');
    const packageSteps = visibleSteps(packages, user, () => true, false).map((s) => s.title);
    const checkInSteps = visibleSteps(checkIn, user, () => true, false).map((s) => s.title);
    expect(packageSteps).not.toContain('Open gym and sessions');
    expect(checkInSteps).not.toContain('Sessions and drop-ins');

    const packageStepsOn = visibleSteps(packages, user, () => true, true).map((s) => s.title);
    const checkInStepsOn = visibleSteps(checkIn, user, () => true, true).map((s) => s.title);
    expect(packageStepsOn).toContain('Open gym and sessions');
    expect(checkInStepsOn).toContain('Sessions and drop-ins');
  });
});

describe('tutorial find / locate steps', () => {
  it('defines a find path for every scenario except getting-around', () => {
    for (const scenario of allScenarios()) {
      if (scenario.id === 'getting-around') continue;
      expect(SCENARIO_FIND[scenario.id], scenario.id).toBeTruthy();
    }
  });

  it('prepends a Management tab then Packages card for the packages guide', () => {
    const user = { role: 'Owner', access: EXPECTED_KEYS.Owner };
    const steps = visibleSteps(findTutorialScenario('packages'), user, () => true, true);
    expect(steps[0].title).toBe('Open Management');
    expect(steps[0].findStep).toBe(true);
    expect(steps[1].title).toBe('Open Packages');
    expect(steps[1].target).toBe('mgmt-packages');
    expect(steps[1].route).toBe('/management');
    expect(steps.some((s) => s.title === 'Package catalog')).toBe(true);
  });

  it('uses Check In for Receptionist drop-ins and Management for Owner', () => {
    const receptionist = buildFindSteps('drop-ins', { role: 'Receptionist' });
    expect(receptionist[0].title).toBe('Open Check In');
    const owner = buildFindSteps('drop-ins', { role: 'Owner' });
    expect(owner[0].title).toBe('Open Management');
    expect(owner[1].target).toBe('mgmt-drop-ins');
  });

  it('skips locate steps for getting-around', () => {
    const user = { role: 'Owner', access: EXPECTED_KEYS.Owner };
    const steps = visibleSteps(findTutorialScenario('getting-around'), user, () => true);
    expect(steps[0].title).toBe('Page tabs');
    expect(steps[0].findStep).toBeFalsy();
  });

  it('routes Head Coach assign-tasks through Management Assign Coaches', () => {
    const steps = buildFindSteps('assign-tasks', { role: 'Head Coach' });
    expect(steps[0].title).toBe('Open Management');
    expect(steps.some((s) => s.target === 'mgmt-assign-coaches')).toBe(true);
  });
});

describe('tutorial task assign guide gating', () => {
  const assignGuard = guardForPath('/tasks/assign');
  const filterGuard = guardForPath('/tasks/filter');
  const hasFeature = () => true;

  function rolesSeeingGuide(scenarioId) {
    const scenario = findTutorialScenario(scenarioId);
    const roles = [];
    for (const role of Object.keys(EXPECTED_KEYS)) {
      const user = { role, access: EXPECTED_KEYS[role] };
      if (visibleSteps(scenario, user, hasFeature).length > 0) roles.push(role);
    }
    return roles.sort();
  }

  // The task assign API (taskRoutes assigningGuard) refuses Accountant, so neither the
  // page nor its guide opens for them (QA 2026-12-11 H18).
  it('hides assign-tasks and task-filter from Accountant, whom the task API refuses', () => {
    const accountant = { role: 'Accountant', access: EXPECTED_KEYS.Accountant };
    expect(canEnterRoute(accountant, assignGuard)).toBe(false);
    expect(canEnterRoute(accountant, filterGuard)).toBe(false);
    expect(visibleSteps(findTutorialScenario('assign-tasks'), accountant, hasFeature).length).toBe(0);
    expect(visibleSteps(findTutorialScenario('task-filter'), accountant, hasFeature).length).toBe(0);
  });

  it('matches assign-tasks visibility to roles that can open /tasks/assign', () => {
    const seeing = rolesSeeingGuide('assign-tasks');
    const expected = Object.keys(EXPECTED_KEYS).filter((role) => canEnterRoute(
      { role, access: EXPECTED_KEYS[role] },
      assignGuard,
    )).sort();
    expect(seeing).toEqual(expected);
  });
});

const VIRTUAL_TARGETS = new Set([
  'main',
  'header',
  'tab-nav',
  'mobile-nav',
  'help-btn',
  'bot-btn',
  'global-search',
  'profile-menu',
  'notif-bell',
  'location-switcher',
  'member-body',
  'member-panel',
  'staff-body',
  'member-tabs',
  'member-actions',
  'management-board',
  'reports-board',
  'retail-tabs',
  'report-header',
  'report-body',
]);

describe('tutorial walkthrough target consistency', () => {
  const declaredIds = scanWalkthroughIds(FRONTEND_SRC);
  const revealKeys = scanRevealKeys(FRONTEND_SRC);

  function allStepTargets() {
    const targets = new Set();
    for (const scenario of allScenarios()) {
      for (const step of scenario.steps || []) {
        if (step.target) targets.add(step.target);
      }
      for (const step of buildFindSteps(scenario.id, { role: 'Owner' })) {
        if (step.target) targets.add(step.target);
      }
    }
    return [...targets].sort();
  }

  it('declares a find path for every scenario including new package and tasks guides', () => {
    for (const id of ['tasks-hub', 'request-package', 'upgrade-package', 'refund-package']) {
      expect(SCENARIO_FIND[id], id).toBeTruthy();
    }
  });

  it('maps each scenario step target to a walkthrough id in the app (or virtual chrome)', () => {
    const missing = allStepTargets().filter((target) => {
      if (VIRTUAL_TARGETS.has(target)) return false;
      if (target.startsWith('nav-')) return false;
      return !declaredIds.has(target);
    });
    expect(missing).toEqual([]);
  });

  it('wires every reveal key in tutorial data to a component hook', () => {
    const used = new Set();
    for (const scenario of allScenarios()) {
      for (const step of scenario.steps || []) {
        if (step.reveal) used.add(step.reveal);
      }
    }
    const missing = [...used].filter((key) => !revealKeys.has(key)).sort();
    expect(missing).toEqual([]);
  });
});

describe('Arabic guides', () => {
  // The i18n audit only scans pages and components, so guide text is checked here.
  it('has Arabic for every guide text, including the generated find steps', () => {
    const texts = tutorialSections.flatMap((section) => [
      section.title,
      ...section.scenarios.flatMap((scenario) => [
        scenario.title,
        scenario.subtitle,
        scenario.badge,
        ...scenario.steps.flatMap((item) => [item.title, item.description]),
      ]),
    ]);
    for (const role of Object.keys(EXPECTED_KEYS)) {
      for (const scenario of sectionsForUser({ role, access: EXPECTED_KEYS[role] }, () => true, true).flatMap((section) => section.scenarios)) {
        texts.push(...scenario.steps.flatMap((item) => [item.title, item.description]));
      }
    }
    expect([...new Set(texts)].filter((text) => text && !AR[text])).toEqual([]);
  });
});
