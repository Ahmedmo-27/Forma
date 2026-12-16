/**
 * What is going on now: how full the gym is, waitlists, what waits for a yes, maintenance checks and app orders.
 * Same shape as the entries in answers.js. Waitlists are counted by POST /bot/data (table waitlist).
 */
import { canSeeRoute } from '../lib/canSeeRoute.js';
import { hasAccess } from '../lib/access.js';
import { CONTRACT_REVIEW_ROLES } from '../lib/roles.js';
import { tr } from '../i18n/translate.js';
import { canOpen, QUIET } from './answers.js';
import { count } from './custom.js';
import { onlyNow } from './own.js';

const SHOWN = 10;
const withBranch = (text, f) => (f.branch ? `${text} (${f.branch})` : text);
// Others hold the "members" key and can open the App inbox page, but the API refuses them.
const DESK = ['Owner', 'General Manager', 'Sales Manager', 'Receptionist', 'Sales'];
const inBranch = (id, branchId) => !branchId || String(id) === String(branchId);

// ── How full the gym is ──────────────────────────────────────────────────────

const LEVELS = { quiet: tr('Quiet'), moderate: tr('Moderate'), busy: tr('Busy'), packed: tr('Packed') };

async function fetchCrowd(api, _query, { branchId }) {
  const { data } = await api.getLocationOccupancy();
  return {
    // The API gives every branch this person can see, whichever one is selected.
    branches: data.branches.filter(({ locationId }) => inBranch(locationId, branchId)).map(({ name, count: people, level, currentPeak, nextPeak }) => ({ name, people, level, currentPeak, nextPeak })),
    unassigned: branchId ? 0 : data.unassigned || 0,
  };
}

function replyCrowd({ branches, unassigned }, query, f) {
  const { t } = f;
  const people = branches.reduce((sum, branch) => sum + branch.people, unassigned);
  const only = branches.length === 1 ? branches[0] : null;
  const vars = { count: f.num(people), level: t(LEVELS[only?.level] || '') };
  const unset = branches.filter(({ level }) => !level).map(({ name }) => name);
  return {
    text: withBranch(only?.level ? t(tr('{level} right now. People in the gym: about {count}.'), vars) : t(tr('People in the gym right now: about {count}.'), vars), f),
    rows: only ? [] : branches.map(({ name, people: inside, level }) => ({ label: name, value: level ? `${f.num(inside)} (${t(LEVELS[level])})` : f.num(inside) })),
    notes: [
      only?.currentPeak && t(tr('This is a peak hour, until {time}.'), { time: only.currentPeak.end }),
      only && !only.currentPeak && only.nextPeak && t(tr('The next peak hour today starts at {time}.'), { time: only.nextPeak.start }),
      unassigned > 0 && t(tr('{count} of them checked in without a branch.'), { count: f.num(unassigned) }),
      unset.length > 0 && t(tr('I can’t say if it is busy at {list}: the owner has not set how many people count as busy.'), { list: unset.join(t(', ')) }),
      t(tr('This is an estimate. Members check in but not out, so each one is counted for a set time after they arrive.')),
      onlyNow(query, f),
    ],
  };
}

// ── Waitlists ────────────────────────────────────────────────────────────────

/** "Waitlist tomorrow": the same table, cut to the days of the classes. Answered by CUSTOM. */
export const WAITING = { table: 'waitlist', measure: 'count', by: 'class', dates: 'date', order: 'most', where: [] };

async function fetchWaitlist(api) {
  const [classes, held] = await Promise.all([
    count(api, { table: 'waitlist', by: 'class' }),
    count(api, { table: 'waitlist', where: [{ field: 'status', is: 'is', value: 'held' }] }),
  ]);
  return { total: classes.value, held: held.value, classes: classes.groups, count: classes.groupCount };
}

function replyWaitlist({ total, held, classes, count: classCount }, query, f) {
  const { t } = f;
  return {
    text: withBranch(total ? t(tr('People on a class waitlist: {count}.'), { count: f.num(total) }) : t(tr('Nobody is on a class waitlist.')), f),
    rows: classes.map(({ label, value }) => ({ label: label || t(tr('Not set')), value: f.num(value) })),
    notes: [
      held > 0 && t(tr('A place is being held for {count} of them until they confirm.'), { count: f.num(held) }),
      classCount > classes.length && t(tr('Showing {n} of {total}.'), { n: f.num(classes.length), total: f.num(classCount) }),
      t(tr('This is every class that has not started yet. Classes with the same name are added together.')),
    ],
    chips: [total > 0 && t(tr('Waitlist tomorrow?'))],
  };
}

// ── Waiting for approval ─────────────────────────────────────────────────────

const PENDING = { status: 'pending', page: 1, limit: 1 };
const total = async (request) => (await request).data.pagination.total;

/** Only what this person can accept or refuse. A rep's own requests wait for someone else. */
const APPROVALS = [
  { label: tr('Package requests'), route: '/accounting/package-requests', roles: ['Accountant', 'Owner', 'General Manager'], waiting: (api) => total(api.getPackageExceptions(PENDING, QUIET)) },
  { label: tr('Contracts to review'), route: '/accounting/contract-history', roles: [...CONTRACT_REVIEW_ROLES], waiting: async (api) => (await api.getContracts({ page: 1, limit: 1 }, QUIET)).data.pendingReviewCount },
  { label: tr('Assignment requests'), route: '/sales/requests', roles: ['Sales Manager', 'Owner', 'General Manager'], access: 'approve_requests', waiting: (api) => total(api.getRequests(PENDING, QUIET)) },
  { label: tr('Task assignment requests'), route: '/tasks/requests', roles: ['Owner', 'General Manager'], waiting: (api) => total(api.getTaskAssignmentRequests(PENDING, QUIET)) },
  { label: tr('Freeze and PT requests from the app'), route: '/app-inbox', roles: DESK, waiting: async (api) => (await api.getAppInboxSummary(QUIET)).data.requests },
  { label: tr('InstaPay payments to check'), route: '/app-inbox', roles: DESK, waiting: async (api) => (await api.getAppInboxSummary(QUIET)).data.toVerify },
];
const approvalsFor = ({ user, hasFeature }) => APPROVALS.filter(({ route, roles, access }) => roles.includes(user?.role) && hasAccess(user, access) && canSeeRoute(user, hasFeature, route));

async function fetchApprovals(api, _query, ctx) {
  const sources = approvalsFor(ctx);
  const results = await Promise.allSettled(sources.map(({ waiting }) => waiting(api)));
  // Refused is not the same as failed: trying again would not help, so it is left out.
  const checked = sources.map(({ label, route }, i) => ({ label, route, waiting: results[i].value ?? null, error: results[i].reason })).filter(({ error }) => error?.response?.status !== 403);
  if (!checked.length) throw results[0].reason;
  if (checked.every(({ error }) => error)) throw checked[0].error;
  return checked.map(({ label, route, waiting }) => ({ label, route, waiting }));
}

function replyApprovals(sources, query, f) {
  const { t } = f;
  const rows = sources.filter(({ waiting }) => waiting > 0).sort((a, b) => b.waiting - a.waiting);
  const failed = sources.filter(({ waiting }) => waiting == null);
  const sum = rows.reduce((all, { waiting }) => all + waiting, 0);
  const list = (items) => items.map(({ label }) => t(label)).join(t(', '));
  return {
    text: sum ? t(tr('Waiting for your approval: {count}.'), { count: f.num(sum) }) : t(tr('I found nothing waiting for your approval.')),
    rows: rows.map(({ label, waiting }) => ({ label: t(label), value: f.num(waiting) })),
    // The button opens the longest list.
    route: rows[0]?.route,
    notes: [
      failed.length > 0 && t(tr('I could not check these: {list}. Try again in a moment.'), { list: list(failed) }),
      t(tr('I checked: {list}.'), { list: list(sources.filter(({ waiting }) => waiting != null)) }),
      f.oneBranch && t(tr('Some of these have no branch, so they are counted for the whole gym.')),
      onlyNow(query, f),
    ],
  };
}

// ── Maintenance ──────────────────────────────────────────────────────────────

async function fetchMaintenance(api, _query, { branchId }) {
  const branches = (await api.listLocations()).data.locations.filter(({ _id }) => inBranch(_id, branchId));
  // The board is given one branch at a time.
  const boards = await Promise.all(branches.map(({ _id }) => api.getMaintenanceBoard({ locationId: _id }, QUIET)));
  return boards.flatMap(({ data }, i) => data.items.map(({ title, status, nextDueAt }) => ({ title, status, nextDueAt, branch: branches.length > 1 ? branches[i].name : null })));
}

function replyMaintenance(checks, query, f) {
  const { t } = f;
  const order = (a, b) => new Date(a.nextDueAt) - new Date(b.nextDueAt);
  const late = checks.filter(({ status }) => status === 'overdue').sort(order);
  const open = [...late, ...checks.filter(({ status }) => status === 'due').sort(order)];
  let text = t(tr('No maintenance checks are set up yet.'));
  if (open.length) text = t(tr('Maintenance checks overdue: {late}. Due: {due}.'), { late: f.num(late.length), due: f.num(open.length - late.length) });
  else if (checks.length) text = t(tr('All maintenance checks are done for now.'));
  return {
    text: withBranch(text, f),
    rows: open.slice(0, SHOWN).map(({ title, status, nextDueAt, branch }) => ({
      label: [title, branch].filter(Boolean).join(' · '),
      value: status === 'overdue' ? t(tr('overdue since {date}'), { date: f.day(nextDueAt) }) : t(tr('due by {date}'), { date: f.day(nextDueAt) }),
    })),
    notes: [
      open.length > SHOWN && t(tr('Showing {n} of {total}.'), { n: f.num(SHOWN), total: f.num(open.length) }),
      t(tr('These are the regular checks on the maintenance page. Forma does not record machines that break down.')),
      onlyNow(query, f),
    ],
  };
}

// ── The member app ───────────────────────────────────────────────────────────

const fetchAppOrders = async (api) => (await api.getAppInboxSummary(QUIET)).data;

function replyAppOrders({ packageOrders, dropInOrders, toVerify, needsAttention, requests, bookingsToday }, query, f) {
  const { t } = f;
  const open = packageOrders + dropInOrders;
  return {
    text: open ? t(tr('Open orders from the app: {count}.'), { count: f.num(open) }) : t(tr('There are no open orders from the app.')),
    rows: [
      open > 0 && [tr('Package orders'), packageOrders],
      open > 0 && [tr('Class drop-in orders'), dropInOrders],
      [tr('Freeze and PT requests from the app'), requests],
      [tr('Class bookings in the next 24 hours'), bookingsToday],
    ].filter(Boolean).map(([label, value]) => ({ label: t(label), value: f.num(value) })),
    notes: [
      toVerify > 0 && t(tr('Orders with an InstaPay payment to check: {count}.'), { count: f.num(toVerify) }),
      needsAttention > 0 && t(tr('Orders paid by card where the package still has to be added by hand: {count}.'), { count: f.num(needsAttention) }),
      f.oneBranch && t(tr('Package orders and requests have no branch, so they are counted for the whole gym.')),
      onlyNow(query, f),
    ],
  };
}

const CLASS_PAGES = ['/sales/schedule', '/checkin'];

export const OPERATIONS = [
  // GET /locations/occupancy is open to all staff, for their own branches. No page shows the headcount.
  { id: 'data.crowd', title: tr('How busy the gym is now'), route: null, allowed: ({ user, hasFeature }) => Boolean(user) && hasFeature('checkin'), fetch: fetchCrowd, reply: replyCrowd, next: ['data.check-ins', 'data.classes'] },
  { id: 'data.waitlist', title: tr('Class waitlists'), route: '/sales/schedule', allowed: (ctx) => ctx.hasSessions && ctx.hasFeature('packages') && CLASS_PAGES.some((route) => canOpen(route)(ctx)), fetch: fetchWaitlist, reply: replyWaitlist, next: ['data.classes'] },
  { id: 'data.approvals', title: tr('Waiting for approval'), route: null, allowed: (ctx) => approvalsFor(ctx).length > 0, fetch: fetchApprovals, reply: replyApprovals, next: ['data.app-orders'] },
  { id: 'data.maintenance', title: tr('Maintenance checks due'), route: '/maintenance', allowed: (ctx) => canOpen('/maintenance')(ctx) && hasAccess(ctx.user, 'maintenance_checklist'), fetch: fetchMaintenance, reply: replyMaintenance },
  { id: 'data.app-orders', title: tr('Orders from the app'), route: '/app-inbox', allowed: (ctx) => DESK.includes(ctx.user?.role) && canOpen('/app-inbox')(ctx), fetch: fetchAppOrders, reply: replyAppOrders, next: ['data.approvals'] },
];
