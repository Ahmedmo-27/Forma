/**
 * "Where to find this" steps prepended to walkthroughs.
 * Each scenario points at a nav tab and, when needed, a Management/Reports card
 * or a retail sub-tab so staff learn the path before the feature tour.
 */

export function navWalkthroughId(label) {
  return `nav-${String(label || '')
    .toLowerCase()
    .replace(/&/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')}`;
}

function tabStep(tabLabel, description) {
  return {
    title: `Open ${tabLabel}`,
    description,
    target: navWalkthroughId(tabLabel),
    route: '',
    fallback: '[data-walkthrough="tab-nav"], [data-walkthrough="mobile-nav"]',
    findStep: true,
  };
}

function chromeStep(title, description, target, fallback = 'header') {
  return {
    title,
    description,
    target,
    route: '',
    fallback,
    findStep: true,
  };
}

function hubCardStep({ hubRoute, hubLabel, cardLabel, cardTarget, section }) {
  const where = section ? `Under ${section}, tap ${cardLabel}.` : `Tap ${cardLabel}.`;
  return {
    title: `Open ${cardLabel}`,
    description: `${where} That opens the page this guide covers.`,
    target: cardTarget,
    route: hubRoute,
    fallback: hubLabel === 'Reports'
      ? '[data-walkthrough="reports-board"]'
      : '[data-walkthrough="management-board"]',
    findStep: true,
  };
}

function retailSubStep(subTab) {
  return {
    title: `Open ${subTab}`,
    description: `On Bar & Shop, use the ${subTab} tab at the top of the page.`,
    target: 'retail-tabs',
    route: '/retail/pos',
    fallback: '[data-walkthrough="retail-tabs"]',
    findStep: true,
  };
}

/** Default find paths by scenario id. Role overrides live under byRole. */
export const SCENARIO_FIND = {
  'getting-around': { kind: 'skip' },

  'your-account': {
    kind: 'chrome',
    title: 'Your name',
    description: 'Open your name in the top bar. Profile, password, and WhatsApp connect live in that menu.',
    target: 'profile-menu',
  },
  notifications: {
    kind: 'chrome',
    title: 'Notification bell',
    description: 'The bell is in the top bar. Open it for requests and updates for your role.',
    target: 'notif-bell',
  },

  inbox: { kind: 'tab', tab: 'Inbox' },
  'connect-channels': {
    kind: 'tab',
    tab: 'Inbox',
    extraDescription: 'Then open Connect channels from the inbox header when you manage WhatsApp links.',
  },
  'check-in': { kind: 'tab', tab: 'Check In' },
  'member-directory': { kind: 'tab', tab: 'Members' },
  'add-member': { kind: 'tab', tab: 'Members' },
  contacts: { kind: 'tab', tab: 'Contacts' },
  maintenance: {
    kind: 'tab',
    tab: 'Maintenance',
    byRole: {
      Owner: { kind: 'management', card: 'Maintenance', target: 'mgmt-maintenance', section: 'Operations' },
      'General Manager': { kind: 'management', card: 'Maintenance', target: 'mgmt-maintenance', section: 'Operations' },
      'Sales Manager': { kind: 'management', card: 'Maintenance', target: 'mgmt-maintenance', section: 'Operations' },
    },
  },

  'retail-pos': { kind: 'tab', tab: 'Bar & Shop' },
  'retail-sales': { kind: 'retail', tab: 'Bar & Shop', subTab: 'Sales' },
  'retail-products': { kind: 'retail', tab: 'Bar & Shop', subTab: 'Products' },
  'retail-vendors': { kind: 'retail', tab: 'Bar & Shop', subTab: 'Vendors' },
  'retail-reports': { kind: 'retail', tab: 'Bar & Shop', subTab: 'Revenue' },

  'sales-dashboard': { kind: 'tab', tab: 'Dashboard' },
  'my-members': { kind: 'tab', tab: 'Members' },
  'add-guest': { kind: 'tab', tab: 'Members' },
  'my-call-center': { kind: 'tab', tab: 'Call Center' },
  'manager-call-center': { kind: 'tab', tab: 'Call Center' },
  'sales-requests': { kind: 'management', card: 'Requests', target: 'mgmt-requests', section: 'Operations' },
  packages: { kind: 'management', card: 'Packages', target: 'mgmt-packages', section: 'Operations' },
  'whatsapp-templates': { kind: 'management', card: 'WA Messages', target: 'mgmt-wa-messages', section: 'Operations' },
  'import-members': { kind: 'reports', card: 'Import Members', target: 'report-import-members', section: 'Data' },

  'manage-sessions': { kind: 'management', card: 'Sessions', target: 'mgmt-sessions', section: 'Operations' },
  'session-categories': { kind: 'management', card: 'Session categories', target: 'mgmt-session-categories', section: 'Operations' },
  'session-schedule': { kind: 'tab', tab: 'Schedule' },
  'drop-in-pricing': { kind: 'management', card: 'Drop-in pricing', target: 'mgmt-drop-in-pricing', section: 'Operations' },
  'drop-ins': {
    kind: 'management',
    card: 'Drop-ins',
    target: 'mgmt-drop-ins',
    section: 'Operations',
    byRole: {
      Receptionist: {
        kind: 'tab',
        tab: 'Check In',
        extraDescription: 'On Check In, use Drop-ins when this gym runs sessions.',
      },
    },
  },

  'coach-dashboard': { kind: 'tab', tab: 'Dashboard' },
  'coach-members': { kind: 'tab', tab: 'Members' },
  'coach-checkin': { kind: 'tab', tab: 'Check In' },
  'coach-transfers': {
    kind: 'tab',
    tab: 'Transfers',
    byRole: {
      'Head Coach': { kind: 'management', card: 'Transfers', target: 'mgmt-transfers', section: 'Team & Staff' },
    },
  },
  'coach-attendance': {
    kind: 'tab',
    tab: 'Attendance',
    byRole: {
      Owner: { kind: 'management', card: 'Attendance', target: 'mgmt-attendance', section: 'Operations' },
      'General Manager': { kind: 'management', card: 'Attendance', target: 'mgmt-attendance', section: 'Operations' },
      'Sales Manager': { kind: 'management', card: 'Attendance', target: 'mgmt-attendance', section: 'Operations' },
    },
  },
  'coach-team': { kind: 'management', card: 'Coaches Team', target: 'mgmt-coach-team', section: 'Team & Staff' },
  'coach-targets': {
    kind: 'management',
    card: 'Coaches Team',
    target: 'mgmt-coach-team',
    section: 'Team & Staff',
    extraDescription: 'Open a coach team view, then use Targets when your role can set them.',
  },
  'create-coach': { kind: 'management', card: 'Create Coach Account', target: 'mgmt-create-coach', section: 'Team & Staff' },

  'tasks-hub': { kind: 'tab', tab: 'Tasks' },
  'assign-tasks': {
    kind: 'tab',
    tab: 'Tasks',
    byRole: {
      Owner: {
        kind: 'management',
        card: 'Assign Coaches',
        target: 'mgmt-assign-coaches',
        section: 'Members',
        extraDescription: 'Under Members, Assign Coaches opens the same task desk as the Tasks tab.',
      },
      'General Manager': {
        kind: 'management',
        card: 'Assign Coaches',
        target: 'mgmt-assign-coaches',
        section: 'Members',
        extraDescription: 'Under Members, Assign Coaches opens the same task desk as the Tasks tab.',
      },
      'Head Coach': {
        kind: 'management',
        card: 'Assign Coaches',
        target: 'mgmt-assign-coaches',
        section: 'Members',
        extraDescription: 'Under Members, Assign Coaches opens the same task desk as the Tasks tab.',
      },
    },
  },
  'my-tasks': { kind: 'tab', tab: 'Tasks' },
  'task-filter': { kind: 'tab', tab: 'Tasks' },

  'accounting-dashboard': { kind: 'tab', tab: 'Dashboard' },
  contracts: {
    kind: 'tab',
    tab: 'Contracts',
    byRole: {
      Owner: { kind: 'management', card: 'Contracts', target: 'mgmt-contracts', section: 'Team & Staff' },
      'General Manager': { kind: 'management', card: 'Contracts', target: 'mgmt-contracts', section: 'Team & Staff' },
      'Sales Manager': { kind: 'management', card: 'Contracts', target: 'mgmt-contracts', section: 'Team & Staff' },
    },
  },
  'package-requests': {
    kind: 'tab',
    tab: 'Requests',
    byRole: {
      Owner: { kind: 'management', card: 'Package Requests', target: 'mgmt-package-requests', section: 'Accounting' },
      'General Manager': { kind: 'management', card: 'Package Requests', target: 'mgmt-package-requests', section: 'Accounting' },
    },
  },
  targets: {
    kind: 'tab',
    tab: 'Targets',
    byRole: {
      Owner: { kind: 'reports', card: 'Targets', target: 'report-targets', section: 'Revenue & Performance' },
      'General Manager': { kind: 'reports', card: 'Targets', target: 'report-targets', section: 'Revenue & Performance' },
      'Sales Manager': { kind: 'reports', card: 'Targets', target: 'report-targets', section: 'Revenue & Performance' },
    },
  },

  reports: { kind: 'tab', tab: 'Reports' },
  analytics: { kind: 'tab', tab: 'Analytics' },
  management: { kind: 'tab', tab: 'Management' },
  'owner-dashboard': { kind: 'tab', tab: 'Dashboard' },
  teams: { kind: 'management', card: 'Team', target: 'mgmt-team', section: 'Team & Staff' },
  'access-control': {
    kind: 'tab',
    tab: 'Access',
    byRole: {
      'Sales Manager': { kind: 'management', card: 'Access Control', target: 'mgmt-access', section: 'Admin' },
      'Head Coach': { kind: 'management', card: 'Access Control', target: 'mgmt-access', section: 'Admin' },
    },
  },
  'gym-settings': { kind: 'tab', tab: 'Settings' },

  'member-profile': { kind: 'tab', tab: 'Members', extraDescription: 'Open any member from the list to see their profile.' },
  'member-personal': { kind: 'tab', tab: 'Members', extraDescription: 'Open a member, then use the Personal tab.' },
  'member-packages': { kind: 'tab', tab: 'Members', extraDescription: 'Open a member, then use the Packages tab.' },
  'payment-plans': { kind: 'tab', tab: 'Members', extraDescription: 'Open a member with an open deposit or installment plan, then use Packages.' },
  'request-package': { kind: 'tab', tab: 'Members', extraDescription: 'Open a member, then use Packages to request a plan or exception.' },
  'upgrade-package': { kind: 'tab', tab: 'Members', extraDescription: 'Open a member Packages tab to upgrade the active plan.' },
  'refund-package': { kind: 'tab', tab: 'Members', extraDescription: 'Open a member Packages tab to refund the last sale.' },
  'cancel-package': { kind: 'tab', tab: 'Members', extraDescription: 'Open a member Packages tab to cancel a plan.' },
  'transfer-package': { kind: 'tab', tab: 'Members', extraDescription: 'Open a member Packages tab to transfer a plan.' },
  'private-sessions': { kind: 'tab', tab: 'Members', extraDescription: 'Open a member, then use Private sessions when coaching is on.' },
  'member-freeze': { kind: 'tab', tab: 'Members', extraDescription: 'Open a member, then use Freeze.' },
  'member-call-notes': { kind: 'tab', tab: 'Members', extraDescription: 'Open a member, then use Call notes.' },
  'member-coach-notes': { kind: 'tab', tab: 'Members', extraDescription: 'Open a member, then use Coach notes.' },
  'member-invitations': { kind: 'tab', tab: 'Members', extraDescription: 'Open a member, then use Invitations.' },
  'member-alerts': { kind: 'tab', tab: 'Members', extraDescription: 'Open a member, then use Alerts.' },
  'member-files': { kind: 'tab', tab: 'Members', extraDescription: 'Open a member, then use Files.' },
  'member-checkins': { kind: 'tab', tab: 'Members', extraDescription: 'Open a member, then use Check-ins.' },
  'member-activity': { kind: 'tab', tab: 'Members', extraDescription: 'Open a member, then use Activity.' },

  'sales-team': {
    kind: 'management',
    card: 'Sales Team',
    target: 'mgmt-sales-team',
    section: 'Team & Staff',
    byRole: {
      Owner: { card: 'Team', target: 'mgmt-team', section: 'Team & Staff' },
    },
  },
  'create-staff': { kind: 'management', card: 'Create Staff Account', target: 'mgmt-create-staff', section: 'Team & Staff' },
  'quick-transfer': { kind: 'management', card: 'Quick Transfer', target: 'mgmt-quick-transfer', section: 'Members' },
  'my-subscriptions': {
    kind: 'management',
    card: 'Packages',
    target: 'mgmt-packages',
    section: 'Operations',
    extraDescription: 'Subscriptions for the gym are managed with packages and member profiles.',
  },

  'report-guests': { kind: 'reports', card: 'Guest Members', target: 'report-guests', section: 'Members' },
  'report-members': { kind: 'reports', card: 'Members', target: 'report-members', section: 'Members' },
  'report-imported': { kind: 'reports', card: 'Imported Members', target: 'report-imported', section: 'Data' },
  'report-executive': { kind: 'reports', card: 'Executive Summary', target: 'report-executive', section: 'Advanced analytics' },
  'report-churn': { kind: 'reports', card: 'Churn', target: 'report-churn', section: 'Advanced analytics' },
  'report-forecast': { kind: 'reports', card: 'Revenue Forecast', target: 'report-forecast', section: 'Advanced analytics' },
  'report-cohorts': { kind: 'reports', card: 'Retention Cohorts', target: 'report-cohorts', section: 'Advanced analytics' },
  'report-attendance': { kind: 'reports', card: 'Attendance', target: 'report-attendance', section: 'Advanced analytics' },
  'report-funnel': { kind: 'reports', card: 'Conversion Funnel', target: 'report-funnel', section: 'Advanced analytics' },

  'sales-rep-profile': {
    kind: 'management',
    card: 'Sales Team',
    target: 'mgmt-sales-team',
    section: 'Team & Staff',
    extraDescription: 'Open a sales rep from the team list to see their profile.',
    byRole: {
      Owner: { card: 'Team', target: 'mgmt-team', section: 'Team & Staff' },
    },
  },
  'receptionist-profile': {
    kind: 'management',
    card: 'Sales Team',
    target: 'mgmt-sales-team',
    section: 'Team & Staff',
    extraDescription: 'Receptionists appear with the sales team tools when your role can open them.',
    byRole: {
      Owner: { card: 'Team', target: 'mgmt-team', section: 'Team & Staff' },
    },
  },
  'coach-profile': {
    kind: 'management',
    card: 'Coaches Team',
    target: 'mgmt-coach-team',
    section: 'Team & Staff',
    extraDescription: 'Open a coach from the team list to see their profile.',
  },
  'roster-profile': {
    kind: 'management',
    card: 'Team',
    target: 'mgmt-team',
    section: 'Team & Staff',
    extraDescription: 'Open someone from All teams to see their roster profile.',
  },
};

function resolveFindDef(scenarioId, user) {
  const base = SCENARIO_FIND[scenarioId];
  if (!base || base.kind === 'skip') return null;
  if (base.byRole?.[user?.role]) return { ...base, ...base.byRole[user.role] };
  return base;
}

/**
 * Build 1-2 locate steps for a scenario and role.
 */
export function buildFindSteps(scenarioId, user) {
  const def = resolveFindDef(scenarioId, user);
  if (!def) return [];

  if (def.kind === 'chrome') {
    return [chromeStep(def.title, def.description, def.target)];
  }

  if (def.kind === 'tab') {
    const tab = def.tab;
    const desc = [
      `Use the ${tab} tab in the top bar (or bottom bar / More on a phone).`,
      def.extraDescription || '',
    ].filter(Boolean).join(' ');
    return [tabStep(tab, desc)];
  }

  if (def.kind === 'retail') {
    const tab = def.tab || 'Bar & Shop';
    return [
      tabStep(tab, `Use the ${tab} tab in the top bar (or bottom bar / More on a phone).`),
      retailSubStep(def.subTab),
    ];
  }

  if (def.kind === 'management' || def.kind === 'reports') {
    const hubTab = def.kind === 'reports' ? 'Reports' : 'Management';
    const hubRoute = def.kind === 'reports' ? '/reports' : '/management';
    const steps = [
      tabStep(
        hubTab,
        `Use the ${hubTab} tab in the top bar (or More on a phone if the tab is not in the bottom bar).`,
      ),
    ];

    const card = hubCardStep({
      hubRoute,
      hubLabel: hubTab,
      cardLabel: def.card,
      cardTarget: def.target,
      section: def.section,
    });
    if (def.extraDescription) {
      card.description = `${card.description} ${def.extraDescription}`;
    }
    steps.push(card);
    return steps;
  }

  return [];
}
