import { describe as suite, expect, it } from 'vitest';
import { EXPECTED_KEYS } from '../../../Backend/src/tests/roles/expectedAccess.js';
import botQuery from '../../../Backend/src/services/botQuery.js';
import metrics from '../../../Backend/src/services/bi/metrics.js';
import AR from '../i18n/ar.js';
import { ANSWERS, createFormat, DEFAULT_PARTS } from './answers.js';
import { aiRequest, answerWith, ask, describe, fetchAnswer, needsAi, QUESTIONS, renderAnswer } from './catalog.js';
import { OWN } from './own.js';
import { ALL_TENANT_ROLES } from '../tutorials/tutorial-data.js';

const METRICS = Object.entries(metrics.METRICS).map(([key, metric]) => ({ ...metric, key }));
const today = '2026-12-15';
const ctxFor = (role, hasFeature = () => true) => ({ user: { role, access: EXPECTED_KEYS[role] }, hasFeature, hasSessions: true, today });
const owner = ctxFor('Owner');
const refuse = (status) => Promise.reject(Object.assign(new Error('no'), { response: { status } }));

const sales = { subscriptionsRevenue: 61000, ptPacksRevenue: 12000, gymDropInsRevenue: 3500, classDropInsRevenue: 4000 };
const days = (value) => Array.from({ length: 30 }, (_, i) => ({ date: `2026-11-${String(i + 1).padStart(2, '0')}`, value: i === 9 ? value * 2 : value }));
const dashboard = (over = {}) => ({
  empty: false,
  localDate: today,
  asOf: `${today}T12:00:00Z`,
  timezone: 'Africa/Cairo',
  range: { firstDay: '2026-10-01', days: 999, prevDays: 999 },
  kpis: METRICS.map(({ key, unit }) => ({ key, unit, value: unit === 'rate' ? 0.5 : 2000, previous: unit === 'rate' ? 0.4 : 3000, rate: { value: 0.1, min: 20, sample: 30 } })),
  series: { membershipSalesPiasters: days(5000), checkIns: days(5), newJoins: days(1) },
  lists: {
    atRisk: [{ name: 'A', ends: `${today}T00:00:00Z` }],
    ptExpiring: [{ name: 'B', sessions: 3, expires: `${today}T00:00:00Z` }],
    frozenDue: [{ name: 'C' }],
  },
  forecast: { revenuePiasters: 100000, expiring: 4, renewalRate: 0.5, sample: 30 },
  ...over,
});
const COACHES = [['Omar Ali', 12, 8, 40, 25], ['Omar Samy', 5, 5, 10, 10], ['Sara', 0, 0, 0, 0]].map(([name, total, active, totalPTSessions, usedPTSessions]) => ({ name, stats: { total, active, totalPTSessions, usedPTSessions } }));
const REPS = [['Ahmed', 'Sales', 10000, 8000, 20], ['Mona', 'Sales', 2000, 2500, 9], ['Boss', 'Sales Manager', 20000, 10500, 0]].map(([name, role, monthlyTarget, monthlyRevenue, total]) => ({ name, role, monthlyTarget, stats: { monthlyRevenue, total, active: total } }));
const sold = (rep, money, date, over) => ({ kind: 'package', rep, money, renewal: 'no', member: 'M', date, ...over });
const BOT_ROWS = {
  pt: [{ coach: 'Omar Ali', sessions: 2, date: today }, { coach: 'Omar Ali', sessions: 1, date: '2026-12-02' }, { coach: 'Omar Samy', sessions: 1, date: today }, { coach: 'Left Coach', sessions: 1, date: today }, { coach: 'Omar Ali', sessions: 1, date: '2026-11-05' }],
  classes: [{ class: 'Yoga', coach: 'Sara, Omar Ali', status: 'scheduled', date: today }, { class: 'Spin', coach: 'Sara', status: 'scheduled', date: today }, { class: 'Spin', coach: 'Omar Samy', status: 'cancelled', date: today }],
  sales: [sold('Ahmed', 6000, '2026-12-02'), sold('Ahmed', 2000, '2026-12-03', { renewal: 'yes' }), sold('Mona', 2500, '2026-12-03'), sold('Ahmed', 9000, '2026-12-04', { kind: 'pt pack' }), sold('Mona', 1000, '2026-11-05')],
  members: [
    { member: 'Hana', memberKey: '1', status: 'active', source: 'Social media', age: 30, agegroup: '25-34', birthday: today, joined: '2026-12-03' }, { member: 'Omar', memberKey: '2', status: 'active', source: 'referral', age: 20, agegroup: '18-24', birthday: '2026-12-18', joined: '2026-12-04' },
    { member: 'Nour', memberKey: '3', status: 'active', source: 'Social media', age: 34, agegroup: '25-34', birthday: '2027-01-02', joined: '2026-12-05' }, { member: 'Ziad', memberKey: '4', status: 'active', source: '', age: null, agegroup: '', birthday: '', joined: '2026-11-05' },
    { member: 'Guest', memberKey: '5', status: 'guest', source: '', age: 60, agegroup: '55+', birthday: '2026-12-22', joined: '2026-10-05' },
  ],
  waitlist: [
    { class: 'Yoga', member: 'A', memberKey: '1', branch: 'Maadi', status: 'waiting', date: today, hour: 18 }, { class: 'Yoga', member: 'B', memberKey: '2', branch: 'Maadi', status: 'held', date: '2026-12-16', hour: 18 },
    { class: 'Spin', member: 'C', memberKey: '3', branch: 'Zayed', status: 'waiting', date: '2026-12-16', hour: 19 },
  ],
  payments: [
    { payment: 'cash', kind: 'package', member: 'A', money: 3000, date: '2026-12-02' }, { payment: 'card', kind: 'package', member: 'B', money: 6000, date: '2026-12-03' },
    { payment: 'unknown', kind: 'pt pack', member: 'B', money: 1000, date: '2026-12-04' }, { payment: 'cash', kind: 'package', member: 'C', money: 4000, date: '2026-11-04' },
  ],
  unpaid: [
    { member: 'Ahmed', memberKey: '1', plan: 'installments', late: 'yes', owed: 500, due: '2026-12-01' }, { member: 'Ahmed', memberKey: '1', plan: 'installments', late: 'no', owed: 700, due: '2026-12-31' },
    { member: 'Mona', memberKey: '2', plan: 'deposit', late: 'yes', owed: 1500, due: '2026-12-10' }, { member: 'Ali', memberKey: '3', plan: 'deposit', late: 'no', owed: 900, due: '2027-01-05' },
  ],
};
const totalOf = (total) => async () => ({ data: { pagination: { total } } });
const CROWD = [
  { locationId: 'm', name: 'Maadi', count: 42, level: 'busy', currentPeak: { start: '18:00', end: '21:00' }, nextPeak: null },
  { locationId: 'z', name: 'Zayed', count: 5, level: null, currentPeak: null, nextPeak: null },
];
const BOARDS = {
  m: [{ title: 'Clean AC', status: 'overdue', nextDueAt: '2026-12-10T10:00:00Z' }, { title: 'Oil treadmills', status: 'due', nextDueAt: '2026-12-16T10:00:00Z' }, { title: 'Done one', status: 'ok', nextDueAt: '2027-01-10T10:00:00Z' }],
  z: [{ title: 'Fire exits', status: 'overdue', nextDueAt: '2026-12-01T10:00:00Z' }],
};
const PACKS = [{ name: 'Gold', price: 1500, duration: '3 months', freezeLimitDays: 14, opensSessionIds: [{ name: 'Yoga' }], sessionCredits: 8 }, { name: 'Silver', price: 600, duration: '1 month', accessType: 'sessions', sessionLimit: 12 }, { name: 'Gold Plus', price: 4000, duration: '12 months', opensAllSessions: true }];
const fakeApi = (over = {}) => ({
  getPackages: async () => ({ data: { count: 3, packages: PACKS } }),
  getCoachTeam: async () => ({ data: { team: COACHES } }),
  getSalesTeam: async () => ({ data: { team: REPS } }),
  getAppNotifications: async () => ({ data: { notifications: [{ en: { title: 'Ramadan offer' }, createdAt: `${today}T10:00:00Z`, stats: { members: 45, devices: 52, delivered: 40 } }, { ar: { title: 'عرض' }, createdAt: '2026-12-01T10:00:00Z', stats: {} }] } }),
  getLocationOccupancy: async () => ({ data: { branches: CROWD, unassigned: 3 } }),
  listLocations: async () => ({ data: { locations: [{ _id: 'm', name: 'Maadi' }, { _id: 'z', name: 'Zayed' }] } }),
  getMaintenanceBoard: async ({ locationId }) => ({ data: { items: BOARDS[locationId] } }),
  getPackageExceptions: totalOf(2),
  getRequests: totalOf(5),
  getTaskAssignmentRequests: totalOf(0),
  getContracts: async () => ({ data: { pendingReviewCount: 4 } }),
  getAppInboxSummary: async () => ({ data: { packageOrders: 3, dropInOrders: 2, requests: 1, bookingsToday: 9, toVerify: 2, needsAttention: 1 } }),
  getSalesManagerRevenue: async () => ({ data: { currency: 'EGP', range: sales } }),
  getRetailSummary: async () => ({ data: { totals: { gymShare: 4000, vendorShare: 6000 } } }),
  getBiDashboard: async () => ({ data: dashboard() }),
  getBiInsights: async () => ({ data: { insights: [{ title: 'T', action: 'Do it' }] } }),
  suggestBiObjectives: async () => ({ data: { suggestions: [
    { key: 'grow_renewals', direction: 'up', kind: 'rate', baseline: 0.4, achievable: 0.5 },
    { key: 'reduce_churn', direction: 'down', kind: 'rate', baseline: 0.1, achievable: 0.2 },
  ] } }),
  getAllMembers: async () => ({ data: { members: [{ name: 'M', status: 'active', subscriptions: [{ endDate: '2026-12-20T00:00:00Z', status: 'active' }] }], pagination: { total: 7 } } }),
  getSchedule: async () => ({ data: { slots: [{ sessionId: { name: 'Yoga' }, startAt: `${today}T16:00:00Z`, bookedCount: 3, capacity: 20 }] } }),
  getMySalesRevenue: async () => ({ data: { currency: 'EGP', currentMonthDropInRevenue: 500, monthlyBreakdown: [{ month: '2026-10', revenue: 4000, salesCount: 2 }, { month: '2026-11', revenue: 9000, salesCount: 6 }, { month: '2026-12', revenue: 7500, salesCount: 5 }] } }),
  getSalesMySubscriptions: async () => ({ data: { count: 2, totalRevenue: 3000 } }),
  getMyCoachStats: async () => ({ data: { stats: { total: 9, active: 4, totalPTSessions: 60, usedPTSessions: 25, monthlyPTSessions: 11 } } }),
  getCoachingClients: async () => ({ data: { counts: { total: 6, pt_ending: 2, no_plan: 5 }, total: 3, clients: [{ name: 'Hana', coachName: 'Ali', pt: { endDate: '2026-12-20T10:00:00Z' } }, { name: 'Omar', coachName: 'Mai', pt: { endDate: '2027-01-05T10:00:00Z' } }, { name: 'Nour', coachName: 'Ali', pt: { endDate: '2027-01-06T10:00:00Z' } }] } }),
  getAdherenceSummary: async () => ({ data: { rows: [
    { name: 'Hana', coach: { name: 'Ali' }, flags: ['no_logs_4d', 'low_adherence_14d'], workout: { adherencePct: 0.2 }, nutrition: { adherencePct: null } },
    { name: 'Omar', coach: { name: 'Mai' }, flags: ['weight_against_goal'], workout: { adherencePct: 0.6 }, nutrition: { adherencePct: 0.9 } },
    { name: 'Nour', coach: { name: 'Ali' }, flags: [], workout: { adherencePct: 1 }, nutrition: { adherencePct: null } },
  ] } }),
  getMyClasses: async ({ date }) => ({ data: { classes: [{ session: { name: 'Spin' }, location: { name: 'Maadi' }, startAt: `${date}T16:00:00Z`, checkedInCount: 1, bookedCount: 3, capacity: 20 }] } }),
  getAssignedTaskHistory: async () => ({ data: { history: [
    { member: { name: 'New' }, status: 'pending', assignedAt: '2026-12-14T10:00:00Z', completedAt: null },
    { member: { name: 'Old' }, status: 'pending', assignedAt: '2026-12-01T10:00:00Z', completedAt: null },
    { member: { name: 'Done' }, status: 'completed', assignedAt: '2026-12-01T10:00:00Z', completedAt: `${today}T08:00:00Z` },
  ] } }),
  getRetailSales: async () => ({ data: { sales: [
    { total: 200, refundedTotal: 50, items: [{ name: 'Water', qty: 4, refundedQty: 1 }, { name: 'Bar', qty: 1, refundedQty: 0 }] },
    { total: 100, refundedTotal: 100, items: [{ name: 'Shaker', qty: 1, refundedQty: 1 }] },
  ], pagination: { total: 2 } } }),
  getRetailProducts: async () => ({ data: { products: [{ name: 'Bar', stockQty: 2 }, { name: 'Water', stockQty: 0 }] } }),
  getRetailPayouts: async () => ({ data: { vendors: [{ vendorName: 'Juice Co', unbilled: 300, pending: 1000 }, { vendorName: 'Paid Co', unbilled: 0, pending: 0 }, { vendorName: 'Protein Co', unbilled: 2000, pending: 0 }] } }),
  getBotData: async (spec) => ({ data: { ...botQuery.summarise(BOT_ROWS[spec.table], botQuery.dataBody.parse(spec)), currency: 'EGP' } }),
  ...over,
});

const allowedRole = (id) => ALL_TENANT_ROLES.find((role) => describe(id, ctxFor(role)));

const format = (lang, over) => createFormat({ lang, today, branch: 'all branches', ...over });

/** A chat that fetches like the panel does. say() gives the finished reply. */
function chat(ctx = owner, { api = fakeApi(), lang = 'en' } = {}) {
  const messages = [];
  return async (text) => {
    const reply = ask(text, ctx, messages);
    if (reply.type === 'data' && !reply.data) reply.data = await fetchAnswer(reply, api, ctx);
    messages.push({ mine: true, text }, reply);
    return reply.type === 'data' ? { ...reply, ...renderAnswer(reply, ctx, format(lang)) } : reply;
  };
}

suite('bot: questions answered with numbers', () => {
  it.each([
    ['how much did the gym make last week', 'data.revenue', '2026-12-07', '2026-12-13'],
    ['الجيم عمل كام الاسبوع اللي فات', 'data.revenue', '2026-12-07', '2026-12-13'],
    ['el gym 3amal kam el osbo3 elly fat', 'data.revenue', '2026-12-07', '2026-12-13'],
    ['how much money did we make yesterday', 'data.revenue', '2026-12-14', '2026-12-14'],
    ['how many people joined last month', 'data.new-members', '2026-11-01', '2026-11-30'],
    ['كام عضو جديد الشهر ده', 'data.new-members', '2026-12-01', today],
    ['how many check-ins today', 'data.check-ins', today, today],
    ['how many pt sessions were used last week', 'data.pt-used', '2026-12-07', '2026-12-13'],
    ['refunds last month', 'data.refunds', '2026-11-01', '2026-11-30'],
    ['how much did we make in november', 'data.revenue', '2026-11-01', '2026-11-30'],
    ['ايراد شهر 11', 'data.revenue', '2026-11-01', '2026-11-30'],
    ['how is the gym doing this week', 'data.summary', '2026-12-14', today],
  ])('"%s"', (text, id, from, to) => {
    expect(ask(text, owner)).toMatchObject({ type: 'data', id, query: { period: { from, to } } });
  });

  it.each([
    ['shop revenue', 'retail-reports'],
    ['analytics', 'analytics'],
  ])('leaves "%s" to its page', (text, id) => {
    const entries = [...new Set(['Sales', 'Owner', 'Sales Manager'].map((role) => ask(text, ctxFor(role))).filter((r) => r.type === 'answer').map((r) => r.entries[0].id))];
    expect(entries.some((entry) => entry.includes(id.split('-')[0])), entries.join()).toBe(true);
    expect(ask(text, owner).type).not.toBe('data');
  });

  it.each([
    ['General Manager', ['data.revenue', 'data.new-members', 'data.check-ins', 'data.expiring', 'data.refunds']],
    ['Sales Manager', ['data.revenue', 'data.new-members', 'data.check-ins', 'data.expiring']],
    ['Accountant', ['data.revenue']],
    ['Receptionist', ['data.expiring']],
    ['Sales', ['data.expiring']],
  ])('%s may ask', (role, ids) => {
    for (const id of ids) expect(describe(id, ctxFor(role)), `${role}: ${id}`).toBeTruthy();
  });

  it('refuses the gym’s money to everyone else, and points Sales to their own page', () => {
    for (const role of ['Receptionist', 'Coach', 'Retail', 'Sales']) {
      const reply = ask('how much did the gym make last week', ctxFor(role));
      expect(reply.type, role).toBe('denied');
      expect(reply.entries.map((entry) => entry.id), role).toEqual(role === 'Sales' ? ['sales-dashboard'] : []);
    }
    expect(ask('how many check ins this week', ctxFor('Accountant')).type).toBe('denied');
  });

  it.each(['how much did we make next friday', 'how much did we make since ramadan', 'revenue on 40 december'])('does not answer "%s" for other dates', (text) => {
    expect(ask(text, owner).type).toBe('unread');
  });

  it.each([
    ['revenue on 5 december', 'data.revenue', '2026-12-05', '2026-12-05'],
    ['how much did we make since monday', 'data.revenue', '2026-12-14', today],
    ['revenue in november last year', 'data.revenue', '2025-11-01', '2025-11-30'],
    ['how many check ins on friday', 'data.check-ins', '2026-12-11', '2026-12-11'],
    ['revenue this quarter', 'data.revenue', '2026-10-01', today],
    ['ايراد يوم 5 نوفمبر', 'data.revenue', '2026-11-05', '2026-11-05'],
  ])('counts "%s" for exactly those dates', (text, id, from, to) => {
    expect(ask(text, owner)).toMatchObject({ type: 'data', id, query: { implied: false, period: { from, to } } });
  });

  it.each(['revenue tomorrow', 'revenue on 31 february', 'revenue since november 2024'])('says it cannot count "%s"', (text) => {
    expect(ask(text, owner).type).toBe('dates');
  });

  it('counts memberships that already ended, not the ones about to', () => {
    for (const role of ['Sales', 'Receptionist', 'Owner']) {
      for (const text of ['who expired this month', 'مين اشتراكه خلص الشهر ده']) {
        expect(ask(text, ctxFor(role)), `${role}: ${text}`).toMatchObject({ type: 'data', id: 'data.custom', query: { spec: { dates: 'ends', where: [{ value: 'expired' }] }, period: { from: '2026-12-01', to: today, prevFrom: '2026-11-01' } } });
      }
    }
    expect(ask('who is expiring this month', ctxFor('Receptionist'))).toMatchObject({ id: 'data.expiring' });
    expect(ask('how many memberships end on 5 january', owner)).toMatchObject({ id: 'data.custom', query: { spec: { where: [] }, period: { from: '2027-01-05', to: '2027-01-05', prevFrom: null } } });
  });

  it('gives the front desk its check-ins and classes, without the Analytics page', async () => {
    const desk = ctxFor('Receptionist');
    let sent;
    const api = fakeApi({ getBotData: async (spec) => { sent = spec; return { data: { value: 42, previous: 40 } }; }, getBiDashboard: () => refuse(403) });
    const checkIns = await chat(desk, { api })('how many check-ins today');
    expect(checkIns.text).toContain('42');
    expect(checkIns.text).toContain('2 more than');
    expect(checkIns.entries[0].route).toBe('/checkin');
    expect(botQuery.dataBody.safeParse(sent).error).toBeUndefined();
    const say = chat(desk);
    expect(await say('what classes are on today')).toMatchObject({ id: 'data.classes', query: { period: { from: today, to: today } }, rows: [{ label: 'Yoga', value: '18:00, 3 of 20 booked' }] });
    expect(await say('and tomorrow?')).toMatchObject({ id: 'data.classes', query: { period: { from: '2026-12-16', to: '2026-12-16' } } });
    expect((await say('and this week?')).query.period.to).toBe('2026-12-20');
    expect(describe('data.classes', { ...desk, hasSessions: false })).toBeNull();
  });

  it('answers a shop cashier with the shop’s sales', () => {
    expect(ask('what did we sell today', ctxFor('Retail'))).toMatchObject({ type: 'data', id: 'data.shop-sales', query: { period: { from: today, to: today } } });
  });

  it('answers a coach with their own classes, and "expired members" without dates to its page', () => {
    for (const role of ['Coach', 'Head Coach']) expect(ask('what classes are on today', ctxFor(role)), role).toMatchObject({ type: 'data', id: 'data.my-sessions' });
    expect(ask('what classes are on today', { ...owner, hasSessions: false }).type).toBe('denied');
    expect(ask('who expired', owner)).toMatchObject({ type: 'answer', entries: [{ id: 'page.expired' }] });
  });

  it('says profit and other costs are not recorded, only to people who may see the money', () => {
    for (const text of ['profit this month', 'what is our profit', 'how much is rent', 'ارباح الشهر ده']) expect(ask(text, owner).type, text).toBe('untracked');
    expect(ask('profit this month', ctxFor('Coach')).type).toBe('denied');
    expect(ask('how much does it cost', owner).type).not.toBe('untracked');
  });

  it('sends exports to the page that has the button, for the roles that have it', () => {
    expect(ask('export members to excel', owner)).toMatchObject({ type: 'answer', entries: [{ id: 'member-directory' }] });
    expect(ask('export members to excel', ctxFor('Receptionist'))).toMatchObject({ type: 'denied', title: 'Excel export' });
  });

  it('does not take "today" alone for a question about tasks', () => {
    expect(ask('weather today', owner).type).toBe('none');
    expect(ask('what do I need to do today', ctxFor('Sales'))).toMatchObject({ type: 'data', id: 'data.my-tasks' });
  });

  it('has an answer for every Analytics number, with the feature the API asks for', () => {
    for (const { key, feature } of METRICS) {
      expect(ANSWERS.find((entry) => entry.kpi === key)?.feature, key).toBe(feature);
    }
  });

  it('answers "next 2 weeks" for anyone with a member list', () => {
    for (const role of ['Owner', 'Sales', 'Receptionist', 'Coach']) {
      expect(ask('memberships expiring in the next 2 weeks', ctxFor(role)), role).toMatchObject({ type: 'data', id: 'data.expiring', query: { ahead: 14 } });
    }
  });
});

suite('bot: follow-ups', () => {
  it('follows the example chat', async () => {
    const say = chat();
    const first = await say('how much did the gym make last week');
    expect(first.text).toContain('The gym made 84,500 EGP last week (Mon');
    expect(first.text).toContain('all branches');
    expect(first.rows.map((row) => row.value)).toEqual(['61,000 EGP', '12,000 EGP', '3,500 EGP', '4,000 EGP', '4,000 EGP']);

    const without = await say('without the shop');
    expect(without.text).toContain('80,500 EGP last week');
    const lastMonth = await say('and last month?');
    expect(lastMonth).toMatchObject({ id: 'data.revenue', query: { period: { from: '2026-11-01', to: '2026-11-30' } } });
    expect(lastMonth.text).toContain('Without');
    expect((await say('add the vendors’ share')).text).toContain('86,500');
    expect((await say('reset')).query.parts).toEqual(DEFAULT_PARTS);
    expect((await say('only pt packs')).text).toContain('12,000');
  });

  it('keeps the numbers when only the parts change, and starts fresh in a new chat', async () => {
    let calls = 0;
    const api = fakeApi({ getSalesManagerRevenue: async () => { calls += 1; return { data: { currency: 'EGP', range: sales } }; } });
    const say = chat(owner, { api });
    await say('how much did the gym make last week');
    await say('remove the shop');
    expect(calls).toBe(2);
    expect((await chat()('how much did the gym make last week')).query.parts).toBeNull();
  });

  it('counts only the parts a full question names, for that question', async () => {
    const say = chat();
    expect((await say('how much did the gym make last week without the shop')).text).toContain('80,500');
    expect((await say('shop revenue last week')).text).toContain('Only Shop (the gym’s share): 4,000 EGP last week');
    expect((await say('how much did the gym make from pt last week')).text).toContain('12,000');
    expect((await say('how much did the gym make yesterday')).query.parts).toBeNull();
    await say('without the shop');
    expect((await say('how much did the gym make last month')).text).toContain('80,500');
  });

  it.each([['من غير المحل'], ['شيل المحل'], ['mn 8er el shop']])('understands "%s"', async (text) => {
    const say = chat();
    await say('el gym 3amal kam el osbo3 elly fat');
    expect((await say(text)).text).toContain('80,500');
  });

  it('says that rent and salaries are not recorded', async () => {
    const say = chat();
    await say('how much did the gym make last week');
    for (const text of ['minus the rent', 'and salaries?', 'شيل الايجار', 'من غير المرتبات']) expect((await say(text)).type, text).toBe('untracked');
    expect((await say('without the shop')).text).toContain('80,500');
  });

  it('treats a full question as a new one, and short ones alone as not understood', async () => {
    const say = chat();
    expect((await say('and last month?')).type).not.toBe('data');
    await say('how much did the gym make last week');
    expect((await say('how do I add a member?')).entries[0].id).toBe('add-member');
    expect((await say('without the shop')).type).not.toBe('data');
  });
});

suite('bot: honest replies', () => {
  const render = async (id, api, { ctx = owner, f = {} } = {}) => {
    const reply = answerWith(id, ctx);
    reply.data = await fetchAnswer(reply, api, ctx);
    return renderAnswer(reply, ctx, format('en', f));
  };

  it('says the shop is missing when its report is refused, but fails on any other error', async () => {
    const refused = await render('data.revenue', fakeApi({ getRetailSummary: () => refuse(403) }));
    expect(refused.text).toContain('80,500');
    expect(refused.notes.join()).toContain('shop is not included');
    await expect(render('data.revenue', fakeApi({ getRetailSummary: () => refuse(500) }))).rejects.toThrow();
  });

  it('never shows 0 for numbers it does not have', async () => {
    for (const { id, kpi } of ANSWERS) {
      if (!kpi) continue;
      const reply = await render(id, fakeApi({ getBiDashboard: async () => ({ data: { empty: true } }) }));
      expect(reply.text, id).toMatch(/not enough data/i);
    }
    const noDays = dashboard({ range: { firstDay: '2026-12-15', days: 0, prevDays: 0 } });
    expect((await render('data.new-members', fakeApi({ getBiDashboard: async () => ({ data: noDays }) }))).text).toMatch(/not enough data/i);
  });

  it('is "not available" when the API leaves the card out', async () => {
    expect((await render('data.refunds', fakeApi({ getBiDashboard: async () => ({ data: dashboard({ kpis: [] }) }) }))).denied).toBe(true);
  });

  it('fails instead of answering for other dates when the server ignores them', async () => {
    await expect(render('data.new-members', fakeApi({ getBiDashboard: async () => ({ data: dashboard({ range: undefined }) }) }))).rejects.toThrow();
  });

  it('leaves out goals that point the wrong way', async () => {
    expect((await render('data.goals', fakeApi())).rows.map((row) => row.label)).toEqual(['Get more renewals']);
  });

  it('reads piasters as pounds', async () => {
    expect((await render('data.refunds', fakeApi())).text).toContain('20 EGP');
  });

  // The i18n audit does not scan bot/, so every reply is rendered here.
  it('has Arabic for everything it says, and understands its own suggestions in both languages', async () => {
    const missing = new Set();
    const lost = [];
    const empty = { data: { empty: true } };
    const apis = [
      fakeApi(),
      fakeApi({ getRetailSummary: () => refuse(403), getBiDashboard: async () => empty, getBiInsights: async () => ({ data: {} }), suggestBiObjectives: async () => ({ data: {} }), getAllMembers: async () => ({ data: { members: [], pagination: { total: 0 } } }), getSchedule: async () => ({ data: { slots: [] } }),
        getMySalesRevenue: async () => ({ data: { currentMonthDropInRevenue: 0, monthlyBreakdown: [{ month: '2026-12', revenue: 0, salesCount: 0 }] } }),
        getMyCoachStats: async () => ({ data: { stats: { total: 0, active: 0, totalPTSessions: 0, usedPTSessions: 0, monthlyPTSessions: 0 } } }),
        getCoachingClients: async () => ({ data: { counts: { total: 0 } } }),
        getMyClasses: async () => ({ data: { classes: [] } }),
        getAssignedTaskHistory: async () => ({ data: { history: [] } }),
        getRetailSales: async () => ({ data: { sales: [], pagination: { total: 0 } } }),
        getRetailProducts: async () => ({ data: { products: [] } }) }),
      fakeApi({ getBiDashboard: async () => ({ data: dashboard({ range: { firstDay: today, days: 1, prevDays: 0 }, lists: { atRisk: [], ptExpiring: [], frozenDue: [] }, forecast: { insufficient: true, sample: 2 } }) }) }),
    ];
    for (const { id } of [...ANSWERS, ...OWN]) {
      const person = ctxFor(allowedRole(id));
      for (const api of apis) {
        for (const lang of ['en', 'ar']) {
          const reply = answerWith(id, person);
          reply.data = await fetchAnswer(reply, api, person);
          const f = format(lang, { oneBranch: true });
          const { chips, text } = renderAnswer(reply, person, { ...f, t: (key, vars) => { if (!AR[key]) missing.add(key); return f.t(key, vars); } });
          expect(text, id).not.toMatch(/\{\w+\}|undefined|NaN/);
          for (const chip of chips) {
            const next = ask(chip, person, [reply]);
            if (next.type !== 'data') lost.push(`${id}: ${chip} -> ${next.type}`);
          }
        }
      }
    }
    expect([...missing]).toEqual([]);
    expect([...new Set(lost)]).toEqual([]);
  });
});

it('every suggested data question is one the bot can answer', () => {
  for (const id of Object.keys(QUESTIONS).filter((key) => key.startsWith('data.'))) expect(ask(QUESTIONS[id], ctxFor(allowedRole(id)))).toMatchObject({ type: 'data', id });
});

suite('bot: the person’s own work', () => {
  const rep = { ...ctxFor('Sales'), user: { ...ctxFor('Sales').user, monthlyTarget: 10000 } };
  const coach = ctxFor('Coach');
  const cashier = ctxFor('Retail');

  it('is offered only to the roles the API lets in', () => {
    const roles = (id) => ALL_TENANT_ROLES.filter((role) => describe(id, ctxFor(role))).sort();
    expect(roles('data.my-sales')).toEqual(['Sales']);
    expect(roles('data.my-clients')).toEqual(['Coach', 'Head Coach']);
    expect(roles('data.my-sessions')).toEqual(['Coach', 'Head Coach']);
    expect(roles('data.my-tasks')).toEqual(['Coach', 'General Manager', 'Head Coach', 'Owner', 'Sales', 'Sales Manager']);
    for (const id of ['data.shop-sales', 'data.shop-stock']) expect(roles(id), id).toEqual(['Accountant', 'General Manager', 'Owner', 'Receptionist', 'Retail']);
  });

  it.each([
    ['Sales', 'how much did I sell', 'data.my-sales'],
    ['Sales', 'did I reach my target', 'data.my-sales'],
    ['Sales', 'my sales today', 'data.my-sales'],
    ['Sales', 'انا بعت كام النهارده', 'data.my-sales'],
    ['Sales', 'وصلت للتارجت', 'data.my-sales'],
    ['Sales', 'be3t kam el shahr da', 'data.my-sales'],
    ['Sales', 'my tasks', 'data.my-tasks'],
    ['Coach', 'my tasks today', 'data.my-tasks'],
    ['Coach', 'عندي كام مهمة', 'data.my-tasks'],
    ['Coach', 'my clients', 'data.my-clients'],
    ['Head Coach', 'عندي كام عميل', 'data.my-clients'],
    ['Coach', 'my classes tomorrow', 'data.my-sessions'],
    ['Coach', 'my sessions today', 'data.my-sessions'],
    ['Coach', 'عندي كلاسات ايه بكره', 'data.my-sessions'],
    ['Head Coach', '3andy kam class el naharda', 'data.my-sessions'],
    ['Sales', 'sales today', 'data.my-sales'],
    ['Sales', 'how much did i make this month', 'data.my-sales'],
    ['Retail', 'sales today', 'data.shop-sales'],
    ['Coach', 'جدولي النهارده', 'data.my-sessions'],
    ['Owner', 'shop revenue last week', 'data.revenue'],
    ['Receptionist', 'my classes today', 'data.classes'],
    ['Retail', 'how much did I sell today', 'data.shop-sales'],
    ['Retail', 'shop sales today', 'data.shop-sales'],
    ['Retail', 'what did we sell yesterday', 'data.shop-sales'],
    ['Retail', 'المحل باع كام النهارده', 'data.shop-sales'],
    ['Retail', 'what is out of stock', 'data.shop-stock'],
    ['Receptionist', 'المنتجات اللي خلصت', 'data.shop-stock'],
    ['Owner', 'how much did the gym make today', 'data.revenue'],
  ])('%s: "%s" is %s', (role, text, id) => {
    expect(ask(text, ctxFor(role))).toMatchObject({ type: 'data', id });
  });

  it('sends managers who ask about their own sales to the sales page', () => {
    for (const role of ['Owner', 'General Manager', 'Sales Manager']) expect(ask('how much did I sell', ctxFor(role)), role).toMatchObject({ type: 'answer', entries: [{ id: 'sales-dashboard' }] });
  });

  it('measures this month against the target, and other dates without it', async () => {
    const say = chat(rep);
    const month = await say('how much did I sell this month');
    expect(month.text).toContain('7,500 EGP');
    expect(month.text).toContain('75% of your 10,000 EGP target. 2,500 EGP to go.');
    expect(month.rows.map((row) => row.value)).toEqual(['7,000 EGP', '500 EGP', '9,000 EGP']);
    const before = await say('and last month?');
    expect(before.text).toContain('9,000 EGP');
    expect(before.text).toContain('5,000 EGP more');
    expect(before.text).not.toContain('target');
    const day = await say('and today?');
    expect(day.text).toContain('3,000 EGP');
    expect(day.notes.join()).toContain('packages only');
    expect((await chat({ ...rep, user: { ...rep.user, monthlyTarget: 0 } })('my target')).notes.join()).toContain('no monthly target');
    expect((await chat({ ...rep, user: { ...rep.user, monthlyTarget: 5000 } })('my target')).text).toContain('You reached your target');
  });

  it('asks for the head coach’s own clients, and works without the PT Clients page', async () => {
    let sent;
    const head = { ...ctxFor('Head Coach'), user: { ...ctxFor('Head Coach').user, _id: 'me' } };
    const api = fakeApi({ getCoachingClients: async (params) => { sent = params; return { data: { counts: { total: 6, pt_ending: 2 } } }; } });
    expect((await chat(head, { api })('my clients')).text).toContain('PT clients: 6');
    expect(sent.coachId).toBe('me');
    const basic = await chat(ctxFor('Coach', (key) => key !== 'coaching_workouts'), { api: fakeApi({ getCoachingClients: () => refuse(403) }) })('my clients');
    expect(basic.text).toContain('PT clients: 4');
    expect(basic.rows.map((row) => row.value)).toEqual(['9', '35', '11']);
  });

  it('lists a coach’s classes, at most 7 days', async () => {
    const say = chat(coach);
    expect(await say('what classes do I have today')).toMatchObject({ rows: [{ value: '18:00, 4 of 20 booked' }] });
    expect((await say('and this week?')).rows).toHaveLength(7);
    const month = await say('my classes this month');
    expect(month.rows).toHaveLength(7);
    expect(month.text).toContain('15');
    expect(month.notes.join()).toContain('at most 7 days');
  });

  it('counts waiting tasks, oldest first', async () => {
    const reply = await chat(coach)('my tasks today');
    expect(reply.text).toContain('2');
    expect(reply.rows.map((row) => row.label)).toEqual(['Old', 'New']);
    expect(reply.notes).toEqual(['You finished 1 today.']);
  });

  it('adds up every page of shop sales, after refunds', async () => {
    const reply = await chat(cashier)('what did the shop sell today');
    expect(reply.text).toContain('150 EGP');
    expect(reply.rows).toEqual([{ label: 'Water', value: '3 sold' }, { label: 'Bar', value: '1 sold' }]);
    const sale = { total: 10, refundedTotal: 0, items: [] };
    const paged = (total) => fakeApi({ getRetailSales: async ({ page }) => ({ data: { sales: Array(Math.max(0, Math.min(100, total - (page - 1) * 100))).fill(sale), pagination: { total } } }) });
    expect((await chat(cashier, { api: paged(250) })('what did the shop sell today')).text).toContain('2,500 EGP');
    expect((await chat(cashier, { api: paged(2500) })('what did the shop sell this month')).notes.join()).toContain('2,500 receipts');
  });

  it('lists what is low or out of stock', async () => {
    const reply = await chat(cashier)('which products are running low');
    expect(reply.text).toContain('running low: 1. Out of stock: 1.');
    expect(reply.rows).toEqual([{ label: 'Water', value: 'Out of stock' }, { label: 'Bar', value: '2 left' }]);
  });
});

suite('bot: money details', () => {
  const roles = (id) => ALL_TENANT_ROLES.filter((role) => describe(id, ctxFor(role))).sort();

  it('is offered only to the roles the API lets in', () => {
    for (const id of ['data.payments', 'data.unpaid']) expect(roles(id), id).toEqual(['Accountant', 'General Manager', 'Owner', 'Sales Manager']);
    expect(roles('data.vendor-dues')).toEqual(['Accountant', 'General Manager', 'Owner']);
    expect(ask('who owes money', ctxFor('Sales'))).toMatchObject({ type: 'answer', entries: [{ id: 'contracts' }] });
    expect(ask('how much cash today', ctxFor('Sales'))).toMatchObject({ type: 'denied', entries: [{ id: 'sales-dashboard' }] });
    for (const role of ['Receptionist', 'Coach', 'Retail']) for (const text of ['who owes money', 'cash today', 'vendor dues']) expect(ask(text, ctxFor(role)).type, `${role}: ${text}`).toBe('denied');
  });

  it.each([
    ['how much came by instapay', 'data.payments'], ['how much cash today', 'data.payments'], ['payments today', 'data.payments'], ['how much did people pay in visa this week', 'data.payments'],
    ['كام كاش النهارده', 'data.payments'], ['دخل كام انستاباي الشهر ده', 'data.payments'], ['da5al kam cash el naharda', 'data.payments'],
    ['who owes money', 'data.unpaid'], ['unpaid installments', 'data.unpaid'], ['who hasn\'t paid', 'data.unpaid'], ['who did not pay', 'data.unpaid'], ['مين عليه فلوس', 'data.unpaid'], ['مين لسه مدفعش', 'data.unpaid'], ['meen 3aleh feloos', 'data.unpaid'],
    ['vendor dues', 'data.vendor-dues'], ['how much do we owe the vendors', 'data.vendor-dues'], ['علينا كام للموردين', 'data.vendor-dues'],
  ])('answers "%s" without the AI', (text, id) => {
    expect(ask(text, owner)).toMatchObject({ type: 'data', id });
  });

  it.each([['how do I collect an installment', 'payment-plans'], ['installments', 'payment-plans'], ['deposits', 'payment-plans'], ['الاقساط', 'payment-plans'], ['دفع قسط', 'payment-plans'], ['vendor payouts', 'retail-vendors'], ['مستحقات الموردين', 'retail-vendors'], ['instapay payments from the app', 'page.app-inbox']])('leaves "%s" to its guide', (text, id) => {
    expect(ask(text, owner)).toMatchObject({ type: 'answer', entries: [{ id }] });
  });

  it.each(['who paid today', 'مين دفع النهارده', 'who paid in cash today', 'cash drawer', 'how much was paid in cash from the shop'])('does not answer "%s" with another number', (text) => {
    expect(needsAi(ask(text, owner))).toBe(true);
  });

  it('splits the money by method, with a 0 for a method nobody used', async () => {
    const reply = await chat()('how much came by instapay this month');
    expect(reply.text).toContain('10,000 EGP');
    expect(reply.text).toContain('6,000 EGP more');
    expect(reply.rows).toEqual([
      { label: 'Cash', value: '3,000 EGP (30%)' }, { label: 'Visa / card', value: '6,000 EGP (60%)' }, { label: 'InstaPay / bank transfer', value: '0 EGP' }, { label: 'Not recorded', value: '1,000 EGP (10%)' },
    ]);
    expect(reply.notes.join()).toContain('can differ from revenue');
    expect(reply.notes.join()).toContain('The shop is included');
    expect((await chat(ctxFor('Sales Manager'))('cash this month')).notes.join()).toContain('The shop is not included');
  });

  it('names who is late, and counts due dates when dates are asked for', async () => {
    const say = chat();
    const reply = await say('who owes money');
    expect(reply.text).toContain('Members still owe 3,600 EGP. Past the due date: 2,000 EGP. Members who are late: 2.');
    expect(reply.rows).toEqual([{ label: 'Mona', value: '1,500 EGP' }, { label: 'Ahmed', value: '500 EGP' }]);
    const due = await say('What is due this month?');
    expect(due).toMatchObject({ id: 'data.custom', query: { spec: { table: 'unpaid', dates: 'due' }, period: { from: '2026-12-01', to: '2026-12-31' } } });
    expect(due.text).toContain('Still to pay in these dates (1 - 31 Dec, all branches): 2,700 EGP.');
    expect(due.notes.join()).toContain('older unpaid amounts');
    for (const text of ['installments due next week', 'installments due in the next 7 days', 'الاقساط المستحقة الاسبوع الجاي']) expect(ask(text, owner), text).toMatchObject({ type: 'data', id: 'data.custom', query: { spec: { table: 'unpaid' }, period: { from: today, to: '2026-12-22' } } });
    expect((await chat(owner, { api: fakeApi({ getBotData: async (spec) => ({ data: { ...botQuery.summarise([], botQuery.dataBody.parse(spec)), currency: 'EGP' } }) }) })('who owes money')).text).toContain('No member owes anything');
  });

  it('adds up what each vendor is owed', async () => {
    const reply = await chat()('how much do we owe the vendors');
    expect(reply.text).toContain('You owe the vendors 3,300 EGP. Not in a payout yet: 2,300 EGP. In payouts waiting to be paid: 1,000 EGP.');
    expect(reply.rows).toEqual([{ label: 'Protein Co', value: '2,000 EGP' }, { label: 'Juice Co', value: '1,300 EGP' }]);
  });
});

suite('bot: what is going on now', () => {
  const roles = (id) => ALL_TENANT_ROLES.filter((role) => describe(id, ctxFor(role))).sort();
  const DESK = ['General Manager', 'Owner', 'Receptionist', 'Sales', 'Sales Manager'];

  it('is offered only to the roles the API lets in', () => {
    expect(roles('data.crowd')).toEqual([...ALL_TENANT_ROLES].sort());
    expect(roles('data.waitlist')).toEqual(DESK);
    expect(roles('data.app-orders')).toEqual(DESK);
    expect(roles('data.approvals')).toEqual(['Accountant', ...DESK]);
    expect(roles('data.maintenance')).toEqual(['General Manager', 'Owner', 'Receptionist']);
    // Check-in shows neither the headcount nor the waitlist.
    for (const id of ['data.crowd', 'data.waitlist']) expect(describe(id, ctxFor('Receptionist')).route, id).toBeNull();
    expect(describe('data.waitlist', owner).route).toBe('/sales/schedule');
    // GET /maintenance/board needs the checklist key; managing the list alone opens only the page.
    expect(describe('data.maintenance', { ...ctxFor('Sales'), user: { role: 'Sales', access: ['manage_maintenance'] } })).toBeNull();
  });

  it.each([
    ['is the gym busy now', 'data.crowd'], ['is the gym busy', 'data.crowd'], ['how many people are in the gym right now', 'data.crowd'], ['how many people are here now', 'data.crowd'], ['is the gym crowded right now', 'data.crowd'],
    ['الجيم زحمة دلوقتي؟', 'data.crowd'], ['كام واحد في الجيم دلوقتي', 'data.crowd'], ['el gym zahma delwa2ty', 'data.crowd'], ['فيه ناس في الجيم', 'data.crowd'], ['fi nas fel gym', 'data.crowd'], ['is anything waiting for me', 'data.approvals'],
    ['waitlist', 'data.waitlist'], ['which classes have a waiting list', 'data.waitlist'], ['who is on the waitlist', 'data.waitlist'], ['مين على قائمة الانتظار', 'data.waitlist'], ['meen 3ala el waitlist', 'data.waitlist'],
    ['pending approvals', 'data.approvals'], ['what is waiting for my approval', 'data.approvals'], ['what do I need to approve', 'data.approvals'], ['how many requests are waiting', 'data.approvals'], ['الموافقات', 'data.approvals'], ['ايه اللي مستني موافقتي', 'data.approvals'], ['el mowaf2at', 'data.approvals'],
    ['overdue maintenance', 'data.maintenance'], ['what maintenance is due', 'data.maintenance'], ['الصيانة المتأخرة', 'data.maintenance'], ['ايه الصيانة المطلوبة', 'data.maintenance'],
    ['app orders', 'data.app-orders'], ['any new orders from the app', 'data.app-orders'], ['how many app orders today', 'data.app-orders'], ['اوردرات الاعضاء', 'data.app-orders'], ['كام اوردر من الابلكيشن', 'data.app-orders'],
  ])('answers "%s" without the AI', (text, id) => {
    expect(ask(text, owner)).toMatchObject({ type: 'data', id });
  });

  it.each([
    ['peak hours', /attendance/], ['how do I add a maintenance check', /^maintenance$/], ['maintenance', /^maintenance$/], ['package requests', /^package-requests$/], ['الجيم بيزحم امتى', /attendance/], ['broken machine', /^maintenance$/], ['جهاز عطلان', /^maintenance$/], ['equipment maintenance', /^maintenance$/],
    ['approve a package', /^package-requests$/], ['طلبات الباقات', /^package-requests$/], ['member app requests', /^page.app-inbox$/], ['instapay payments to check', /^page.app-inbox$/], ['takeover requests', /^sales-requests$/], ['task approvals', /^page.task-requests$/],
  ])('leaves "%s" to its page', (text, id) => {
    const reply = ask(text, owner);
    expect(reply.type).not.toBe('data');
    for (const entry of reply.entries) expect(entry.id).toMatch(id);
  });

  it('asks when "busy" may mean the hours', () => {
    for (const text of ['when is the gym busy', 'busy hours', 'ساعات الزحمة']) expect(ask(text, owner)).toMatchObject({ type: 'choices', entries: [{ id: 'coach-attendance' }, { id: 'report-attendance' }, { id: 'data.crowd' }] });
  });

  it.each([['was the gym busy yesterday', 'data.check-ins'], ['الجيم كان زحمة امبارح', 'data.check-ins'], ['which day was the busiest', 'data.best-check-in-day'], ['اكتر يوم زحمة', 'data.best-check-in-day'], ['how many check ins today', 'data.check-ins'], ['what should i do next', 'data.next-steps'], ['what classes are on today', 'data.classes']])('does not take over "%s"', (text, id) => {
    expect(ask(text, owner)).toMatchObject({ type: 'data', id });
  });

  it('counts people in the branch that is selected, not in every one the API gives', async () => {
    const all = await chat()('is the gym busy now');
    expect(all.text).toBe('People in the gym right now: about 50. (all branches)');
    expect(all.rows).toEqual([{ label: 'Maadi', value: '42 (Busy)' }, { label: 'Zayed', value: '5' }]);
    expect(all.notes.join()).toContain('3 of them checked in without a branch');
    expect(all.notes.join()).toContain('busy at Zayed');
    const one = await chat({ ...owner, branchId: 'm' })('is the gym busy now');
    expect(one.text).toContain('Busy right now. People in the gym: about 42.');
    expect(one.notes.join()).toContain('until 21:00');
    expect((await chat({ ...owner, branchId: 'z' })('is the gym busy now')).text).toContain('People in the gym right now: about 5.');
  });

  it('counts waitlists, by the day of the class when one is named', async () => {
    const say = chat();
    const reply = await say('who is on the waitlist');
    expect(reply.text).toContain('waitlist: 3.');
    expect(reply.rows).toEqual([{ label: 'Yoga', value: '2' }, { label: 'Spin', value: '1' }]);
    expect(reply.notes.join()).toContain('held for 1 of them');
    const tomorrow = await say('Waitlist tomorrow?');
    expect(tomorrow).toMatchObject({ id: 'data.custom', query: { spec: { table: 'waitlist' }, period: { from: '2026-12-16', to: '2026-12-16' } } });
    expect(tomorrow.text).toContain(': 2.');
    // Past classes have no rows, so there is no yesterday to compare with.
    const now = await chat()('waitlist today');
    expect(now.text).toContain(': 1.');
    expect(now.text).not.toMatch(/more|less|same/);
  });

  it('adds up only what this person can approve, and opens the longest list', async () => {
    const reply = await chat()('what is waiting for my approval');
    expect(reply.text).toBe('Waiting for your approval: 14.');
    expect(reply.rows).toEqual([{ label: 'Assignment requests', value: '5' }, { label: 'Contracts to review', value: '4' }, { label: 'Package requests', value: '2' }, { label: 'InstaPay payments to check', value: '2' }, { label: 'Freeze and PT requests from the app', value: '1' }]);
    expect(reply.route).toBe('/sales/requests');
    const labels = async (role) => (await chat(ctxFor(role))('pending approvals')).rows.map(({ label }) => label);
    expect(await labels('Accountant')).toEqual(['Contracts to review', 'Package requests']);
    expect(await labels('Sales')).toEqual(['InstaPay payments to check', 'Freeze and PT requests from the app']);
    expect(await labels('Sales Manager')).not.toContain('Package requests');
  });

  it('says which approvals it could not check, and fails when it could check none', async () => {
    const reply = await chat(owner, { api: fakeApi({ getContracts: () => refuse(500) }) })('pending approvals');
    expect(reply.text).toContain(': 10.');
    expect(reply.notes.join()).toContain('could not check these: Contracts to review');
    const refused = await chat(owner, { api: fakeApi({ getContracts: () => refuse(403) }) })('pending approvals');
    expect(refused.text).toContain(': 10.');
    expect(refused.notes.join()).not.toContain('Contracts to review');
    await expect(chat(ctxFor('Accountant'), { api: fakeApi({ getContracts: () => refuse(403), getPackageExceptions: () => refuse(403) }) })('pending approvals')).rejects.toMatchObject({ response: { status: 403 } });
    await expect(chat(ctxFor('Accountant'), { api: fakeApi({ getContracts: () => refuse(500), getPackageExceptions: () => refuse(500) }) })('pending approvals')).rejects.toThrow();
  });

  it('lists late maintenance first, branch by branch', async () => {
    const reply = await chat()('overdue maintenance');
    expect(reply.text).toContain('Maintenance checks overdue: 2. Due: 1.');
    expect(reply.rows).toEqual([{ label: 'Fire exits · Zayed', value: 'overdue since 1 Dec' }, { label: 'Clean AC · Maadi', value: 'overdue since 10 Dec' }, { label: 'Oil treadmills · Maadi', value: 'due by 16 Dec' }]);
    expect((await chat({ ...owner, branchId: 'm' })('overdue maintenance')).rows.map(({ label }) => label)).toEqual(['Clean AC', 'Oil treadmills']);
  });

  it('counts open app orders once, with what still needs work', async () => {
    const reply = await chat(ctxFor('Receptionist'))('app orders');
    expect(reply.text).toBe('Open orders from the app: 5.');
    expect(reply.notes.slice(0, 2).join()).toMatch(/to check: 2\..*by hand: 1\./);
  });
});

suite('bot: PT clients', () => {
  it.each([
    ['which clients need attention', 'data.adherence'], ['who is following the plan', 'data.adherence'], ['inactive clients', 'data.adherence'], ['who has not trained this week', 'data.adherence'], ['who hasn’t trained', 'data.adherence'], ['which clients are inactive', 'data.adherence'], ['client progress', 'data.adherence'], ['مين مبيتمرنش', 'data.adherence'], ['meen battal yetmaran', 'data.adherence'],
    ['who has no plan', 'data.no-plan'], ['clients without a workout plan', 'data.no-plan'], ['how many clients have no plan', 'data.no-plan'], ['مين العملاء اللي من غير برنامج', 'data.no-plan'], ['meen malosh program', 'data.no-plan'],
  ])('"%s"', (text, id) => expect(ask(text, owner)).toMatchObject({ type: 'data', id }));

  it.each([['make a workout plan', /^page.pt-clients$/], ['nutrition plan', /^page.pt-clients$/], ['who stopped coming', /^data.at-risk$/], ['inactive members', /^(?!data.adherence)/], ['who trained today', /^(?!data.adherence)/], ['how many no shows', /^(?!data.no-plan)/]])('"%s" is something else', (text, id) => {
    const reply = ask(text, owner);
    expect(reply.entries?.[0]?.id || reply.id || reply.type).toMatch(id);
  });

  it('follows the coaching pages, and the plan the API asks for', () => {
    for (const id of ['data.adherence', 'data.no-plan']) {
      expect([id, ALL_TENANT_ROLES.filter((role) => describe(id, ctxFor(role))).sort()]).toEqual([id, ['Coach', 'General Manager', 'Head Coach', 'Owner']]);
      expect(describe(id, ctxFor('Owner', (key) => key !== 'coaching_workouts'))).toBe(null);
    }
  });

  it('says who needs attention and why', async () => {
    const reply = await chat()('which clients need attention');
    expect(reply.text).toBe('PT clients who need attention: 2 of 3.');
    expect(reply.rows).toEqual([{ label: 'Hana · Ali', value: 'No logs for 4+ days, Under 50% in 14 days' }, { label: 'Omar · Mai', value: 'Weight off goal' }]);
    expect(reply.notes.join()).toContain('60% of their workout days');
    expect((await chat(ctxFor('Coach'))('which clients need attention')).rows[0].label).toBe('Hana');
    expect((await chat(owner, { api: fakeApi({ getAdherenceSummary: async () => ({ data: { rows: [] } }) }) })('which clients need attention')).text).toContain('no PT clients');
  });

  it('gives one number of clients without a plan, wherever it is asked', async () => {
    const reply = await chat()('who has no plan');
    expect(reply.text).toContain(': 3.');
    expect(reply.rows[0]).toEqual({ label: 'Hana · Ali', value: 'PT ends 20 Dec' });
    expect(reply.notes.join()).toContain('2 more have no plan');
    const mine = await chat(ctxFor('Coach'))('my clients');
    expect(mine.rows.find(({ label }) => label === 'Active clients with no plan').value).toBe('3');
  });
});

suite('bot: marketing', () => {
  it.each([
    ['birthdays', 'data.birthdays'], ['whose birthday is it today', 'data.birthdays'], ['birthdays this month', 'data.birthdays'], ['upcoming birthdays', 'data.birthdays'], ['مين عيد ميلاده النهارده', 'data.birthdays'], ['اعياد ميلاد الشهر ده', 'data.birthdays'], ['meen 3eed milado el osbo3 da', 'data.birthdays'],
    ['age groups', 'data.ages'], ['average age', 'data.ages'], ['how old are our members', 'data.ages'], ['اعمار الاعضاء', 'data.ages'], ['a3mar el a3da2', 'data.ages'],
    ['where do new members come from', 'data.sources'], ['الناس عرفتنا منين', 'data.sources'], ['el a3da2 beyego mnen', 'data.sources'],
    ['How did the last app notification do?', 'data.app-notifications'], ['آخر إشعار وصل لكام واحد؟', 'data.app-notifications'], ['Who has a birthday this week?', 'data.birthdays'], ['مين عيد ميلاده الأسبوع ده؟', 'data.birthdays'], ['How old are our members?', 'data.ages'], ['الأعضاء عندهم كام سنة؟', 'data.ages'], ['How do new people find us?', 'data.sources'], ['الناس الجديدة بتيجي منين؟', 'data.sources'],
    ['how did the last notification do', 'data.app-notifications'], ['how did our app notifications do', 'data.app-notifications'], ['نتيجة الاشعارات', 'data.app-notifications'],
    ['how many coupons were used this month', 'data.coupons'], ['campaign results', 'data.coupons'], ['نتيجة الحملة', 'data.coupons'], ['natiget el 7amla', 'data.coupons'],
  ])('"%s"', (text, id) => expect(ask(text, owner)).toMatchObject({ type: 'data', id }));

  it.each(['campaign ideas', 'birthday party ideas', 'write a birthday message', 'ideas for a ramadan campaign', 'افكار حملة رمضان', 'send a push notification', 'what age can join the gym', 'discounts this month', 'how many women members do we have'])('"%s" is something else', (text) => {
    const { id, type } = ask(text, owner);
    expect(type === 'data' && ['data.birthdays', 'data.ages', 'data.sources', 'data.app-notifications', 'data.coupons'].includes(id)).toBe(false);
  });

  it('looks a week ahead, or at the dates asked for', async () => {
    const asked = async (text) => { const reply = await chat()(text); return [reply.data.from, reply.data.to, reply.rows.map(({ label }) => label).join()]; };
    expect(await asked('birthdays')).toEqual([today, '2026-12-22', 'Hana,Omar,Guest']);
    expect(await asked('birthdays today')).toEqual([today, today, 'Hana']);
    expect(await asked('birthdays this month')).toEqual(['2026-12-01', '2026-12-31', 'Hana,Omar,Guest']);
    expect(await asked('birthdays in the next 30 days')).toEqual([today, '2027-01-14', 'Hana,Omar,Guest,Nour']);
    expect(await asked('birthdays in january')).toEqual(['2027-01-01', '2027-01-31', 'Nour']);
    const reply = await chat()('birthdays');
    expect(reply.rows[0].value).toBe('Today');
    expect(reply.notes.join()).toContain('1 of 5 people have no birthdate');
  });

  it('gives ages of active members, youngest first, without the unknown ones', async () => {
    const reply = await chat()('age groups');
    expect(reply.text).toBe('The average age of your active members is 28. The biggest group is 25 to 34.');
    expect(reply.rows.map(({ label, value }) => [label, value])).toEqual([['18 to 24', '1 (33.3%)'], ['25 to 34', '2 (66.7%)']]);
    expect(reply.notes.join()).toContain('1 of 4 active members');
    const none = await chat(owner, { api: fakeApi({ getBotData: async () => ({ data: { value: 0, groups: [] } }) }) })('age groups');
    expect([none.text, none.rows]).toEqual(['No active member has a birthdate saved, so I can’t tell their ages.', []]);
  });

  it('splits new people by source, and says what it has no record of', async () => {
    const reply = await chat()('where do new members come from');
    expect(reply.rows[0]).toEqual({ label: 'Social media', value: '2 (66.7%)' });
    expect((await chat()('campaign results')).text).toContain('has no coupon codes');
    const pushes = await chat()('how did the last notification do');
    expect(pushes.text).toBe('The last app notification reached 40 of 52 phones.');
    expect(pushes.rows[1]).toMatchObject({ label: 'عرض', value: '0 of 0 phones' });
  });

  it('follows the member lists and the App notifications page', () => {
    const roles = (id, hasFeature) => ALL_TENANT_ROLES.filter((role) => describe(id, ctxFor(role, hasFeature))).sort().join();
    expect(roles('data.app-notifications')).toBe('General Manager,Owner,Sales Manager');
    expect(roles('data.app-notifications', (key) => key !== 'mobile_app')).toBe('');
    for (const id of ['data.birthdays', 'data.ages', 'data.sources']) expect(roles(id)).not.toMatch(/Retail/);
    for (const id of ['data.birthdays', 'data.ages', 'data.sources']) expect(roles(id, (key) => key !== 'members')).toBe('');
  });
});

suite('bot: coaches and the sales team', () => {
  it.each([
    'best coach this month', 'coach performance', 'how are the coaches doing', 'how many pt sessions did each coach do', 'which coach has the most clients', 'احسن كوتش الشهر ده', 'احصائيات الكوتشات', 'كل كوتش عمل كام سيشن', 'a7san coach',
  ])('"%s" is about the coaches', (text) => expect(ask(text, owner)).toMatchObject({ type: 'data', id: 'data.coach-team' }));

  it.each([
    'best sales rep this month', 'sales team last month', 'sales statistics', 'how is the sales team doing', 'compare sales of each rep', 'who sold the most packages', 'did we reach the target', 'مين اكتر سيلز باع الشهر ده', 'احصائيات المبيعات', 'مين حقق التارجت', 'meen aktar wa7ed ba3',
  ])('"%s" is about the sales team', (text) => {
    const reply = ask(text, owner);
    expect(reply).toMatchObject({ type: 'data', id: 'data.sales-team' });
    expect(reply.query.name).toBeUndefined();
  });

  it.each([
    ['how is coach Omar doing', 'data.coach-team', 'omar'], ['how many sessions did coach omar ali do last month', 'data.coach-team', 'omar ali'], ['كوتش عمر عمل كام سيشن', 'data.coach-team', 'عمر'],
    ['how much did Ahmed sell last month', 'data.sales-team', 'ahmed'], ['احمد باع بكام', 'data.sales-team', 'احمد'], ['Ahmed’s sales', 'data.sales-team', 'ahmed'], ['did ahmed reach his target', 'data.sales-team', 'ahmed'],
  ])('"%s" is about one person', (text, id, name) => expect(ask(text, owner)).toMatchObject({ id, query: { name } }));

  it.each(['sales', 'sales today', 'best day for sales', 'which package sold the most', 'sales by package', 'protein sales', 'sales targets', 'coach targets', 'how do I add a coach', 'assign ahmed to coach omar', 'which coach is teaching yoga', 'how many coaches do we have', 'my sales', 'how much did I sell', 'new members per rep', 'مبيعات البروتين'])('"%s" is something else', (text) => {
    expect(['data.coach-team', 'data.sales-team']).not.toContain(ask(text, owner).id);
  });

  it('counts each coach, with a shared class for both of them', async () => {
    const reply = await chat()('how are the coaches doing');
    expect(reply.text).toContain(': 5.');
    expect(reply.text).toContain('4 more than the same days last month');
    expect(reply.text).toContain('Most PT sessions: Omar Ali, with 3. Most classes: Sara, with 2. Most members: Omar Ali, with 12.');
    expect(reply.rows).toEqual([
      { label: 'Omar Ali', value: '3 PT sessions', detail: 'Classes: 1 · Members: 12' }, { label: 'Omar Samy', value: '1 PT sessions', detail: 'Classes: 0 · Members: 5' },
      { label: 'Left Coach', value: '1 PT sessions', detail: 'Classes: 0' }, { label: 'Sara', value: '0 PT sessions', detail: 'Classes: 2 · Members: 0' },
    ]);
    expect((await chat()('coach revenue')).notes.join()).toContain('does not record revenue or targets for each coach');
  });

  it('leaves the classes out for someone who may not see them', async () => {
    const api = fakeApi({ getBotData: (spec) => (spec.table === 'classes' ? refuse(403) : fakeApi().getBotData(spec)) });
    expect((await chat(owner, { api })('coach performance')).rows[0].detail).toBe('Members: 12');
  });

  it('asks which one, and keeps the person for the next dates', async () => {
    const say = chat();
    const which = await say('how is coach omar doing');
    expect([which.text, which.chips.slice(0, 2)]).toEqual(['2 people match “omar”. Which one?', ['Coach Omar Ali', 'Coach Omar Samy']]);
    const one = await say('Coach Omar Ali');
    expect(one.text).toContain('Omar Ali gave 3 PT sessions this month so far');
    expect(one.rows.map(({ value }) => value)).toEqual(['3', '1', '8', '12', '15']);
    expect((await say('and last month?')).text).toContain('Omar Ali gave 1 PT sessions last month');
    expect((await say('and coach sara?')).text).toContain('Sara gave 0 PT sessions last month');
    expect((await say('coach zzyx')).chips.slice(0, 3)).toEqual(['Coach Omar Ali', 'Coach Omar Samy', 'Coach Sara']);
  });

  it('counts sales as the Sales Team page does, with this month’s targets', async () => {
    const say = chat();
    const reply = await say('how is the sales team doing');
    expect(reply.text).toContain('The sales team sold 10,500 EGP this month so far');
    expect(reply.text).toContain('The best seller is Ahmed, with 8,000 EGP. Most members: Ahmed, with 20. 1 of 3 reached their target.');
    expect(reply.rows).toEqual([
      { label: 'Ahmed', value: '8,000 EGP', detail: 'Sales: 2 · Members: 20 · 80% of the 10,000 EGP target' }, { label: 'Mona', value: '2,500 EGP', detail: 'Sales: 1 · Members: 9 · 125% of the 2,000 EGP target' },
      { label: 'Boss', value: '0 EGP', detail: 'Sales: 0 · Members: 0 · 52.5% of the 20,000 EGP target' },
    ]);
    expect(reply.notes.join()).toContain('target counts the whole team');
    const before = await say('and last month?');
    expect(before.rows[0]).toMatchObject({ label: 'Mona', value: '1,000 EGP', detail: 'Sales: 1 · Members: 9' });
    expect(before.notes.join()).toContain('Targets are only known for this month');
    const ahmed = await chat()('how much did ahmed sell');
    expect(ahmed.text).toContain('Ahmed sold 8,000 EGP this month so far');
    expect(ahmed.rows.slice(0, 2)).toEqual([{ label: 'Number of sales', value: '2' }, { label: 'Renewals', value: '1' }]);
  });

  it('is for managers only, and never tells the AI who was asked about', () => {
    const roles = (id) => ALL_TENANT_ROLES.filter((role) => describe(id, ctxFor(role))).sort().join();
    expect(roles('data.coach-team')).toBe('Accountant,General Manager,Head Coach,Owner,Sales Manager');
    expect(roles('data.sales-team')).toBe('Accountant,General Manager,Owner,Sales Manager');
    expect(ask('best sales rep', ctxFor('Sales'))).toMatchObject({ type: 'denied', entries: [{ id: 'data.my-sales' }] });
    expect(ask('best coach', ctxFor('Coach'))).toMatchObject({ type: 'denied', entries: [{ id: 'data.my-clients' }] });
    const asked = { mine: true, text: 'how much did ahmed sell' };
    expect(aiRequest('why', owner, [asked, ask(asked.text, owner)]).history).toEqual([]);
  });
});

suite('bot: the front desk', () => {
  const idOfText = (text, ctx = owner) => { const reply = ask(text, ctx); return reply.id || reply.entries?.[0]?.id || reply.type; };

  it.each([
    ['who was late today', 'data.staff-attendance'], ['مين اتاخر النهارده', 'data.staff-attendance'], ['who is late on payments', 'data.unpaid'], ['late installments', 'data.unpaid'], ['مين متاخر في الدفع', 'data.unpaid'],
    ['who opened the notification', 'data.app-notifications'],
    ['who hasn\'t visited in 30 days', 'data.away'], ['مين مجاش بقاله شهر', 'data.away'], ['meen magash ba2alo shahr', 'data.away'], ['who hasn\'t paid', 'data.unpaid'], ['who stopped coming', 'data.at-risk'],
    ['how much is the gold package', 'data.packages'], ['اسعار الباقات', 'data.packages'], ['باقه جولد بكام', 'data.packages'], ['edit package price', 'packages'], ['how do I add a package', 'packages'],
  ])('"%s" goes to %s', (text, id) => expect(idOfText(text)).toBe(id));

  it.each(['who didn\'t come to yoga', 'which package sells the most', 'how many members per package', 'how much did we make from the gold package', 'how much is ahmed\'s package'])('"%s" is something else', (text) => {
    expect(['data.away', 'data.packages']).not.toContain(idOfText(text));
  });

  it('asks for active members away for the whole time', async () => {
    const asked = [];
    const api = fakeApi({ getBotData: async (spec) => { asked.push(spec); return { data: { value: 12, list: [{ label: 'Mona', value: 64 }], named: [] } }; } });
    const reply = await chat(owner, { api })('who hasn\'t visited in 30 days');
    expect(asked[0]).toMatchObject({ table: 'members', where: [{ field: 'status', value: 'active' }, { field: 'away', is: 'over', value: 29 }] });
    expect(reply.text).toBe('Active members who have not come for 30 days or more: 12.');
    expect(reply.rows).toEqual([{ label: 'Mona', value: '64 days' }]);
    expect(reply.notes.join()).toContain('Showing 1 of 12.');
    await chat(owner, { api })('who didn\'t come this month');
    expect(asked[1].where[1].value).toBe(14); // last came before 1 December
  });

  it('tells the price and contents of one package, or lists them', async () => {
    const gold = await chat()('how much is the gold package');
    expect(gold.text).toBe('Gold: 1,500 EGP');
    expect(gold.rows).toContainEqual({ label: 'Classes', value: '8', detail: 'Yoga' });
    expect((await chat()('monthly package price')).text).toBe('Silver: 600 EGP');
    expect((await chat()('package prices')).text).toBe('Packages: 3, from 600 EGP to 4,000 EGP.');
    expect((await chat()('diamond package price')).text).toContain('no package called “diamond”');
    for (const role of ALL_TENANT_ROLES) expect([role, Boolean(describe('data.packages', ctxFor(role)))]).toEqual([role, role !== 'Retail']);
  });

  it('works out whether the target will be reached', async () => {
    const reply = await chat()('will we reach our target this month');
    expect(reply.text).toContain('At this pace, yes: the month would end at 21,700 EGP, and the target is 20,000 EGP. 9,500 EGP is left.');
    expect((await chat()('are we on track for the target')).text).toContain('At this pace');
    expect((await chat()('did we reach the target')).text).not.toContain('At this pace');
    const asked = ask('will we reach our target', owner);
    const oneBranch = renderAnswer({ ...asked, data: await fetchAnswer(asked, fakeApi(), owner) }, owner, createFormat({ lang: 'en', today, branch: 'Maadi', oneBranch: true }));
    expect(oneBranch.text).not.toContain('At this pace');
    expect(oneBranch.notes.join()).toContain('Targets are for all branches');
  });
});
