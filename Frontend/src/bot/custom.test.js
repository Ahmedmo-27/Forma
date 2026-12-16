import { describe as suite, expect, it } from 'vitest';
import botQuery from '../../../Backend/src/services/botQuery.js';
import { EXPECTED_KEYS } from '../../../Backend/src/tests/roles/expectedAccess.js';
import AR from '../i18n/ar.js';
import { createFormat } from './answers.js';
import { aiReply, ask, fetchAnswer, needsAi, renderAnswer } from './catalog.js';
import { FIELDS, TABLES, VALUES } from './custom.js';

const today = '2026-12-15';
const owner = { user: { role: 'Owner', access: EXPECTED_KEYS.Owner }, hasFeature: () => true, hasSessions: true, today };
const missing = new Set();

/** Runs a spec through the real server code on these rows, as POST /bot/data does. */
async function explain(spec, rows, { lang = 'en', fallback = { type: 'none' }, messages = [], own = false } = {}) {
  const parsed = botQuery.parseSpec(JSON.stringify(spec));
  expect(parsed, JSON.stringify(spec)).toBeTruthy();
  const reply = aiReply({ spec: parsed }, fallback, owner, messages);
  let sent;
  const api = { getBotData: async (body) => { sent = botQuery.dataBody.parse(body); return { data: { ...botQuery.summarise(rows, sent), currency: 'EGP', own } }; } };
  reply.data = await fetchAnswer(reply, api, owner);
  const f = createFormat({ lang, today, branch: 'all branches' });
  return { reply, sent, ...renderAnswer(reply, owner, { ...f, t: (key, vars) => { if (!AR[key]) missing.add(key); return f.t(key, vars); } }) };
}

const sale = (item, rep, money, date, over) => ({ kind: 'package', item, rep, member: 'M', memberKey: 'm1', branch: 'Main', renewal: 'no', money, discount: 0, date, ...over });
const SALES = [
  sale('Gold', 'Ahmed Ali', 3000, '2026-12-02'), sale('Gold', 'Mona', 3000, '2026-12-09'),
  sale('Silver', 'Ahmed Samy', 2000, '2026-12-03'), sale('', 'Mona', 500, '2026-12-03', { kind: 'gym drop-in', memberKey: 'm2' }),
  sale('Gold', 'Mona', 1000, '2026-11-05'), sale('Silver', 'Mona', 5000, '2026-11-06'),
  sale('Old', 'Mona', 9999, '2026-11-25'), // outside the compared days
];

suite('bot: which questions go to the AI', () => {
  it.each([
    'which package sells the most', 'sales by package last month', 'who is the best sales rep this month', 'which branch makes the most money',
    'how many women members do we have', 'how many members does coach omar have', 'which class is most popular', 'which products are low on stock',
    'how many no shows last week', 'why did revenue drop this month', 'average sale price of a package', 'how many check ins per branch',
    'who visited the most this month', 'how many members came from instagram', 'how many tasks are still open', 'how much did Ahmed sell last month',
    'compare sales of each rep', 'how many frozen members', 'how many members on the gold package', 'how many staff do we have', 'how many guests do we have',
    'اكتر باقة بتتباع', 'مين اكتر سيلز باع الشهر ده', 'كام عضوة بنات عندنا', 'anhy far3 byksab aktar', 'explain the revenue', 'top 5 customers', 'how much discount did we give per rep',
  ])('"%s"', (text) => expect(needsAi(ask(text, owner))).toBe(true));

  it.each(['how much did the gym make last week', 'how much did the gym make last week without the shop', 'which day was the busiest', 'how many check-ins today', 'what was our best day for sales', 'how do I add a member'])('not "%s"', (text) => {
    expect(needsAi(ask(text, owner))).toBe(false);
  });

  it('asks "do you mean" when the AI has no answer, instead of giving a total that misses the point', () => {
    expect(aiReply({}, ask('how much discount did we give per rep', owner), owner)).toMatchObject({ type: 'choices', unsure: false, entries: [{ id: 'data.discounts' }] });
  });
});

suite('bot: explaining a counted answer', () => {
  it('says the total, the change, who leads and what moved most', async () => {
    const { text, rows } = await explain({ table: 'sales', measure: 'sum', field: 'money', by: 'item' }, SALES);
    expect(text).toContain('Money this month so far');
    expect(text).toContain('8,500 EGP');
    expect(text).toContain('2,500 EGP more than the same days last month');
    expect(text).toContain('The highest is Gold, with 6,000 EGP. That is 70.6% of the total.');
    expect(text).toContain('The biggest change is Gold: up by 5,000 EGP.');
    expect(rows).toEqual([{ label: 'Gold', value: '6,000 EGP (70.6%)' }, { label: 'Silver', value: '2,000 EGP (23.5%)' }, { label: 'Not set', value: '500 EGP (5.9%)' }]);
  });

  it('shows whom a typed name was taken for, and never turns an unknown name into 0', async () => {
    const found = await explain({ table: 'sales', measure: 'sum', field: 'money', where: [{ field: 'rep', value: 'ahmed' }] }, SALES);
    expect(found.text).toContain('5,000 EGP');
    expect(found.notes.join()).toContain('Sales rep: Ahmed Ali, Ahmed Samy');
    expect((await explain({ table: 'sales', where: [{ field: 'item', value: 'Gold Package' }] }, SALES)).text).toContain(': 2.');
    const unknown = await explain({ table: 'sales', measure: 'count', where: [{ field: 'rep', value: 'Karim' }] }, SALES);
    expect(unknown.text).toContain('I found nothing for Sales rep “Karim”');
  });

  it('keeps male and female apart', async () => {
    const people = ['male', 'female', 'female'].map((gender, i) => ({ gender, memberKey: String(i), joined: today }));
    expect((await explain({ table: 'members', where: [{ field: 'gender', value: 'male' }] }, people)).text).toContain('People right now: 1.');
    expect((await explain({ table: 'members', where: [{ field: 'gender', value: 'male' }] }, people.slice(1))).text).toContain('People right now: 0.');
  });

  it('does not single out one of several that are level, and names the lowest when asked', async () => {
    const shop = [['A', 2], ['B', 2], ['C', 1]].map(([product, units]) => ({ product, units, date: today }));
    const most = await explain({ table: 'shop', measure: 'sum', field: 'units', by: 'product' }, shop);
    expect(most.text).toContain('The highest is A, B, with 2.');
    expect(most.text).not.toContain('40%');
    const least = await explain({ table: 'shop', measure: 'sum', field: 'units', by: 'product', order: 'least' }, shop);
    expect(least.text).toContain('The lowest is C, with 1.');
    expect(least.notes.join()).toContain('nothing at all is not listed');
  });

  it('counts people with the same name apart, and a person once', async () => {
    expect((await explain({ table: 'sales', measure: 'unique', field: 'member' }, SALES)).text).toContain(': 2.');
    expect((await explain({ table: 'sales', by: 'member' }, SALES)).rows).toHaveLength(2);
  });

  it('uses typed dates over the AI’s, then the AI’s, and compares with as many days before', async () => {
    const spec = { table: 'sales', measure: 'count', from: '2026-12-01', to: '2026-12-10' };
    expect((await explain(spec, SALES)).sent).toMatchObject({ from: '2026-12-01', to: '2026-12-10', prevFrom: '2026-11-21', prevTo: '2026-11-30' });
    const typed = await explain(spec, SALES, { fallback: ask('compare sales of each rep last week', owner) });
    expect(typed.sent).toMatchObject({ from: '2026-12-07', to: '2026-12-13' });
    const { reply } = typed;
    expect(ask('and last month?', owner, [{ mine: true, text: 'x' }, reply])).toMatchObject({ id: 'data.custom', query: { spec: { table: 'sales' }, period: { from: '2026-11-01', to: '2026-11-30' } } });
  });

  it('looks ahead for classes and end dates, with nothing to compare', async () => {
    const { sent, text } = await explain({ table: 'members', dates: 'ends', from: '2027-01-01', to: '2027-01-31' }, [{ ends: '2027-01-10', status: 'active' }]);
    expect(sent).toMatchObject({ from: '2027-01-01', to: '2027-01-31', prevFrom: null });
    expect(text).toContain(': 1.');
  });

  it('refuses a spec with unknown names, so nothing else can be read', () => {
    for (const spec of [
      { table: 'users' }, { table: 'sales', by: 'phone' }, { table: 'sales', measure: 'sum', field: 'rep' }, { table: 'sales', where: [{ field: '__proto__', value: 'x' }] },
      { table: 'sales', by: 'constructor' }, { table: 'members', where: [{ field: 'gender', value: '$ne' }] }, { table: 'sales', from: '2026-02-31', to: '2026-03-01' }, { table: 'sales', from: '2020-01-01', to: '2026-01-01' },
    ]) expect(botQuery.parseSpec(JSON.stringify(spec)), JSON.stringify(spec)).toBeNull();
    expect(botQuery.parseSpec('{nope')).toBeNull();
    expect(botQuery.dataBody.safeParse({ table: 'sales' }).success).toBe(false);
  });

  it('has a name and Arabic for every table, field and value, and for every sentence', async () => {
    expect(Object.keys(TABLES).sort()).toEqual(Object.keys(botQuery.TABLES).sort());
    for (const [table, { fields, dates, hours, standing }] of Object.entries(botQuery.TABLES)) {
      expect(Boolean(TABLES[table].now), table).toBe(Boolean(standing));
      const row = { memberKey: '1', date: today, joined: today, ends: today, due: today, hour: 9 };
      for (const [field, kind] of Object.entries(fields)) {
        expect(FIELDS[field], field).toBeTruthy();
        if (Array.isArray(kind)) for (const value of kind) expect(VALUES[value], value).toBeTruthy();
        row[field] = Array.isArray(kind) ? kind[0] : kind ? 5 : 'X';
      }
      const other = Object.fromEntries(Object.entries(row).map(([key, value]) => [key, fields[key] === null ? 'Y' : typeof value === 'number' ? value + 1 : value]));
      const rows = [row, row, other, { ...row, date: '2026-11-03' }];
      const amounts = Object.keys(fields).filter((field) => fields[field] && !Array.isArray(fields[field]));
      const groups = [...Object.keys(fields).filter((field) => !amounts.includes(field)), ...(dates.length ? ['day', 'weekday', 'month'] : []), ...(hours ? ['hour'] : [])];
      const specs = [
        ...groups.flatMap((by) => ['most', 'least'].map((order) => ({ table, by, order }))),
        ...amounts.flatMap((field) => ['sum', 'avg', 'max', 'min', 'list'].map((measure) => ({ table, measure, field }))),
        ...dates.map((field) => ({ table, measure: 'list', ...(dates.length > 1 && { field, dates: field, from: today, to: today }) })),
        { table, measure: 'unique', field: groups[0], where: [{ field: groups[0], is: 'not', value: fields[groups[0]]?.[0] || 'X' }] },
        { table, where: [{ field: groups.find((by) => fields[by] === null), value: 'Nobody' }] },
      ];
      for (const spec of specs) {
        for (const lang of ['en', 'ar']) {
          for (const data of [rows, rows.slice(0, 1), []]) {
            const { text, rows: shown, notes } = await explain(spec, data, { lang, own: true });
            expect([text, ...notes, ...shown.flatMap(({ label, value }) => [label, value])].join(' '), JSON.stringify(spec)).not.toMatch(/\{\w+\}|undefined|NaN|null|Invalid/);
          }
        }
      }
    }
    for (const label of [...Object.values(FIELDS), ...Object.values(VALUES), ...Object.values(TABLES).map(({ label }) => label)]) if (!AR[label]) missing.add(label);
    expect([...missing]).toEqual([]);
  });
});
