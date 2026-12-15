import { describe as suite, expect, it } from 'vitest';
import { EXPECTED_KEYS } from '../../../Backend/src/tests/roles/expectedAccess.js';
import metrics from '../../../Backend/src/services/bi/metrics.js';
import AR from '../i18n/ar.js';
import { ANSWERS, createFormat, DEFAULT_PARTS } from './answers.js';
import { answerWith, ask, describe, fetchAnswer, QUESTIONS, renderAnswer } from './catalog.js';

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
const fakeApi = (over = {}) => ({
  getSalesManagerRevenue: async () => ({ data: { currency: 'EGP', range: sales } }),
  getRetailSummary: async () => ({ data: { totals: { gymShare: 4000, vendorShare: 6000 } } }),
  getBiDashboard: async () => ({ data: dashboard() }),
  getBiInsights: async () => ({ data: { insights: [{ title: 'T', action: 'Do it' }] } }),
  suggestBiObjectives: async () => ({ data: { suggestions: [
    { key: 'grow_renewals', direction: 'up', kind: 'rate', baseline: 0.4, achievable: 0.5 },
    { key: 'reduce_churn', direction: 'down', kind: 'rate', baseline: 0.1, achievable: 0.2 },
  ] } }),
  getAllMembers: async () => ({ data: { members: [{ name: 'M', status: 'active', subscriptions: [{ endDate: '2026-12-20T00:00:00Z', status: 'active' }] }], pagination: { total: 7 } } }),
  ...over,
});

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
    ['how much did I sell', 'sales-dashboard'],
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

  it.each(['revenue on 5 december', 'how much did we make since monday', 'revenue in november last year', 'how many check ins on friday'])('does not answer "%s" for other dates', (text) => {
    expect(ask(text, owner).type).toBe('unread');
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
      fakeApi({ getRetailSummary: () => refuse(403), getBiDashboard: async () => empty, getBiInsights: async () => ({ data: {} }), suggestBiObjectives: async () => ({ data: {} }), getAllMembers: async () => ({ data: { members: [], pagination: { total: 0 } } }) }),
      fakeApi({ getBiDashboard: async () => ({ data: dashboard({ range: { firstDay: today, days: 1, prevDays: 0 }, lists: { atRisk: [], ptExpiring: [], frozenDue: [] }, forecast: { insufficient: true, sample: 2 } }) }) }),
    ];
    for (const { id } of ANSWERS) {
      for (const api of apis) {
        for (const lang of ['en', 'ar']) {
          const reply = answerWith(id, owner);
          reply.data = await fetchAnswer(reply, api, owner);
          const f = format(lang, { oneBranch: true });
          const { chips, text } = renderAnswer(reply, owner, { ...f, t: (key, vars) => { if (!AR[key]) missing.add(key); return f.t(key, vars); } });
          expect(text, id).not.toMatch(/\{\w+\}|undefined|NaN/);
          for (const chip of chips) {
            const next = ask(chip, owner, [reply]);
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
  for (const id of Object.keys(QUESTIONS).filter((key) => key.startsWith('data.'))) expect(ask(QUESTIONS[id], owner)).toMatchObject({ type: 'data', id });
});
