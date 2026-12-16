/**
 * How the coaches and the sales team are doing, all of them or one by name: "best coach", "how much did Ahmed sell".
 * The names and targets come from the team pages' APIs, the numbers for any dates from POST /bot/data.
 * A name is read here, in the browser, so it is never sent to the AI model.
 */
import { canSeeRoute } from '../lib/canSeeRoute.js';
import { tr } from '../i18n/translate.js';
import { canOpen, compare, impliedNote, periodChip, QUIET } from './answers.js';
import { count } from './custom.js';
import { fold } from './match.js';
import { daysIn, parsePeriod } from './period.js';

// ── Reading the question ─────────────────────────────────────────────────────

const set = (words) => new Set(fold(words).split(' '));
const COACH = set('coach coaches trainer trainers كوتش الكوتش كوتشات الكوتشات كوتشز الكوتشز كوتشيز الكوتشيز مدرب المدرب مدربين المدربين كباتن الكباتن kotsh');
const REP = set('rep reps seller sellers salesman salesmen salesperson salespeople سيلز السيلز مندوب المندوب مندوبين المندوبين بياعين البياعين');
const SALES = set('sales مبيعات المبيعات mabe3at');
const SELL = set('sell sells sold باع باعت بيبيع ba3 ba3et');
/** They ask who did what, so the answer is the whole list. */
const STATS = set(`best top most highest strongest least lowest worst performance performing perform stats statistics statistic numbers figures report doing compare compared comparison rank ranking each per every reach reached hit
  احسن افضل اكتر اكثر اعلي اقل اسوا اداء احصاييات احصائيات ارقام تقرير كل لكل مقارنه قارن ترتيب حقق حققوا وصل وصلوا عامل عاملين ماشي ماشيين
  a7san afdal aktar aktr a2al ada2 e7sa2eyat arkam kol likol lekol 2aren tarteeb 7a2a2 wasal 3amel 3amleen`);
const REACH = set('track reach reached hit achieve achieved حقق حققت حققوا حققنا وصل وصلت وصلوا وصلنا نحقق هنحقق هيحقق هيحققوا نوصل هنوصل هيوصل هيوصلوا 7a2a2 7a2a2na wasal han7a2a2 hanewsal hay7a2a2');
/** Will the target be reached. Will is also a name, so these count only next to a target. */
const FUTURE = set('on will going gonna be able track pace likely هل ممكن هنقدر momken');
const WHO = set('who which مين انهي meen anhy');
/** What the two answers count. */
const COUNTED = {
  coach: set('pt private personal training session sessions class classes client clients member members give gives gave given حصه حصص الحصص برايفت البرايفت سيشن سيشنز السيشنز كلاس كلاسات الكلاسات عميل عملا العملاء عملاء اعضاء الاعضاء عضو ادي عمل عملوا 7essa 7esas private session clients 3amal 3amalo a3da2'),
  rep: set('client clients member members عضو اعضاء الاعضاء عميل عملاء العملاء a3da2 package packages membership memberships money revenue make made باقات الباقات باقه اشتراك اشتراكات فلوس ba2at eshterakat felos'),
};
/** Forma has no money or targets per coach. */
const MONEY = set('revenue money income earn earned make made ايراد ايرادات فلوس دخل erad felos');
const TARGET = set('target targets تارجت التارجت التارجيت تارجيت الهدف');
const AROUND = set(`how is are was were did do does has have had much many the a an of our all in at to for by and what about show me tell give total number person people his her their we team member men
  هو هي ال في من و عند عنده عندها عندهم بتاع بتوع كام عدد ايه ازاي تيم فريق واحد حد ولا لا طب طيب وريني هات بكام قد احنا
  howa heya el fi men w 3and 3ando 3andohom beta3 beto3 kam 3adad eh ezay team wa7ed tab tayeb bekam bkam`);
/** Omar is also "age", a word of the app. */
const ALSO_NAMES = set('عمر');
const ACTIONS = /(?:^| )(?:how (?:do|can|to|should) (?:i|we|you)|how to|my|i|we(?! (?:reach|hit|achieve|going|gonna|on track|be|likely))|us|add|create|assign|move|change|remove|set)(?= |$)/;
const PAY = /(?:^| )(?:commissions?|salary|salaries|wages?|عموله|عمولات|مرتب|مرتبات|3omola|morattab)(?= |$)/;

/**
 * { kind: 'coach' | 'rep', name, lacks }, { pay: true }, or null when a message is not about the team's numbers.
 * Any word that is not about them, such as "commission" or "yoga", leaves the question to the rest of the bot.
 * isWord(word): true for words of the app itself, which are never read as names.
 */
export function teamIn(text, { isWord }) {
  const owned = /\p{L}['’]s /u.test(text);
  const message = fold(String(text).replace(/(\p{L})['’]s(?= |$)/gu, '$1'));
  if (ACTIONS.test(message)) return null;
  const { period, rest } = parsePeriod(message);
  const words = fold(rest).split(' ');
  const has = (list) => words.some((word) => list.has(word));
  const sold = has(SELL);
  const reached = has(TARGET) && has(REACH);
  if (has(COACH) ? sold : !(has(REP) || has(SALES) || sold || reached)) return null;
  const kind = has(COACH) ? 'coach' : 'rep';
  const about = kind === 'coach' ? COACH : REP;
  if (PAY.test(message) && (has(about) || has(SALES))) return { pay: true };

  const pace = reached && (has(FUTURE) || /(?:^| )(?:[نه]\S*(?:حقق|وصل)\S*|han7a2a2|hanewsal|hay7a2a2)(?= |$)/.test(message));
  const known = [about, TARGET, REACH, ...(pace ? [FUTURE] : []), STATS, WHO, COUNTED[kind], AROUND, ...(kind === 'rep' ? [SALES, SELL] : [MONEY])];
  const at = words.flatMap((word, index) => (/^\d{1,2}$/.test(word) || known.some((list) => list.has(word)) ? [] : [index]));
  if (!at.length) {
    // "Which package sold the most" is not about who sold it.
    if (kind === 'rep' && !has(REP) && sold) return has(WHO) && !/(?:^| )(?:which|انهي|anhy) (?:packages?|memberships?|باقه|اشتراك)/.test(message) ? { kind } : null;
    if (kind === 'coach' && (has(MONEY) || reached)) return { kind, lacks: true };
    // "Coach targets" and "sales targets" are pages.
    const team = has(about) || (has(SALES) && /(?:^| )(?:team|فريق|تيم)(?= |$)/.test(message));
    if (pace && kind === 'rep') return { kind, pace };
    return reached || has(STATS) || (period && team && !has(TARGET)) || (has(WHO) && has(COUNTED[kind])) ? { kind } : null;
  }
  const name = words.slice(at[0], at.at(-1) + 1);
  const next = words[at.at(-1) + 1];
  // The name stands right after "coach" or "rep", or right beside "sold".
  const placed = about.has(words[at[0] - 1]) || (kind === 'rep' && (SELL.has(next) || (reached && (REACH.has(next) || REACH.has(words[at[0] - 1]))) || (words[at[0] - 1] !== 'sales' && SALES.has(words[at[0] - 1])) || (owned && next === 'sales') || (SELL.has(words[at[0] - 1]) && !has(WHO))));
  if (!placed || at.length !== name.length || name.length > 4 || has(WHO) || name.some((word) => (isWord(word) && !ALSO_NAMES.has(word)) || /\d/.test(word) && !/[a-z]/.test(word) || /^ال/.test(word) && name.length === 1)) return null;
  return { kind, name: name.join(' '), lacks: kind === 'coach' && (has(MONEY) || has(TARGET)) };
}

// ── Counting ─────────────────────────────────────────────────────────────────

/** What is open to some of these people and not to others is left out of the answer. */
const unlessRefused = (request) => request.catch((error) => {
  if (error?.response?.status === 403) return null;
  throw error;
});

const named = (people, name) => {
  const exact = people.filter((person) => fold(person.name) === name);
  return exact.length ? exact : people.filter((person) => name.split(' ').every((word) => fold(person.name).includes(word)));
};

/** The value of one name in a counted answer. Unknown, not 0, when the list was cut before it. */
const valueOf = (counted, name) => counted && (counted.groups.find(({ label }) => label === name) || (counted.groupCount > counted.groups.length ? null : { value: 0, previous: 0 }));

/** lists: { key: counted answer }, the main one first. Adds people with numbers who are no longer on the team. */
function rowsOf(team, lists) {
  const [main] = Object.values(lists);
  const names = [...new Set([...team.map(({ name }) => name), ...main.groups.map(({ label }) => label)])];
  return names
    .map((name) => ({ name, stats: team.find((person) => person.name === name)?.stats, target: team.find((person) => person.name === name)?.target, ...Object.fromEntries(Object.entries(lists).map(([key, counted]) => [key, valueOf(counted, name)])) }));
}

const datesOf = ({ from, to, prevFrom, prevTo }) => ({ from, to, prevFrom, prevTo });

/** One person, or who the name could mean. */
async function forTeam(people, name, load) {
  const found = name ? named(people, name) : people;
  if (name && found.length !== 1) return { options: found.map((person) => person.name), team: people.map((person) => person.name) };
  const one = name ? found[0].name : null;
  return { ...(await load(one)), one };
}

async function fetchCoaches(api, { period, name }, { hasFeature }) {
  const { data: { team } } = await api.getCoachTeam(QUIET);
  const people = team.map((coach) => ({ name: coach.name, stats: coach.stats }));
  return forTeam(people, name, async (one) => {
    const where = one ? [{ field: 'coach', value: one }] : [];
    const [sessions, classes] = await Promise.all([
      count(api, { table: 'pt', measure: 'sum', field: 'sessions', by: 'coach', where, ...datesOf(period) }),
      hasFeature('packages') ? unlessRefused(count(api, { table: 'classes', by: 'coach', where: [...where, { field: 'status', value: 'scheduled' }], ...datesOf(period) })) : null,
    ]);
    return { total: sessions.value, before: sessions.previous, rows: rowsOf(people, { sessions, classes }) };
  });
}

// PT packs have no sales credit on the Sales Team page, so they are not counted here either.
const SOLD = [{ field: 'kind', is: 'not', value: 'pt pack' }];
const isThisMonth = ({ unit, offset }) => unit === 'month' && !offset;

async function fetchReps(api, { period, name }) {
  const { data: { team } } = await api.getSalesTeam(QUIET);
  const people = team.map((rep) => ({ name: rep.name, stats: rep.stats, target: rep.monthlyTarget || 0, manages: rep.role === 'Sales Manager' }));
  return forTeam(people, name, async (one) => {
    const where = one ? [...SOLD, { field: 'rep', value: one }] : SOLD;
    const by = { table: 'sales', by: 'rep', ...datesOf(period) };
    const [money, sales, renewals, joined] = await Promise.all([
      count(api, { ...by, measure: 'sum', field: 'money', where }),
      count(api, { ...by, where }),
      one && count(api, { ...by, where: [...where, { field: 'renewal', value: 'yes' }] }),
      one && unlessRefused(count(api, { table: 'members', by: 'rep', dates: 'joined', where: [{ field: 'rep', value: one }], ...datesOf(period) })),
    ]);
    // A sales manager's target is the whole team's, so it is not added to the others.
    const managers = people.filter(({ manages, target }) => manages && target);
    const goal = managers.length === 1 ? managers[0].target : people.filter(({ manages }) => !manages).reduce((sum, { target }) => sum + target, 0);
    return { currency: money.currency, total: money.value, before: money.previous, goal, rows: rowsOf(people, { money, sales, renewals, joined }) };
  });
}

// ── Saying it ────────────────────────────────────────────────────────────────

const SHOWN = 10;

const PICK = 5;
const chipFor = (kind, { t }) => (name) => (kind === 'coach' ? t(tr('Coach {name}'), { name }) : t(tr('Sales rep {name}'), { name }));

function replyOptions({ options, team }, name, kind, f) {
  const { t } = f;
  if (!options.length) {
    // Names are kept as typed, so "احمد" does not find "Ahmed": the team is there to pick from.
    return { chips: team.slice(0, PICK).map(chipFor(kind, f)), text: kind === 'coach' ? t(tr('I found no coach called “{name}”.'), { name }) : t(tr('I found no one on the sales team called “{name}”. For a package or a product, ask “sales of {name} package”.'), { name }) };
  }
  return {
    text: t(tr('{count} people match “{term}”. Which one?'), { count: options.length, term: name }),
    rows: options.slice(0, SHOWN).map((label) => ({ label, value: '' })),
    chips: options.slice(0, PICK).map(chipFor(kind, f)),
  };
}

/** Everyone who shares the highest value, or null when nobody has any. */
function leader(rows, valueIn, f) {
  const most = Math.max(0, ...rows.filter(({ name }) => name).map((row) => valueIn(row) || 0));
  const names = rows.filter((row) => row.name && valueIn(row) === most).map(({ name }) => name);
  return most && names.length <= 3 ? { names: names.join(f.t(', ')), most } : null;
}

const listed = (rows, f) => rows.length > SHOWN && f.t(tr('Showing {n} of {total}.'), { n: f.num(SHOWN), total: f.num(rows.length) });
const called = (name, { t }) => name || t(tr('Not set'));

function replyCoaches({ options, team, one, total, before, rows }, query, f) {
  const { t, num } = f;
  const { period, name } = query;
  if (options) return replyOptions({ options, team }, name, 'coach', f);
  const when = f.when(period);
  const notes = [query.lacks && t(tr('Forma does not record revenue or targets for each coach.')), t(tr('Members and PT clients are as they are now, not for other dates.')), impliedNote(query, t)];
  const chips = [period.unit !== 'range' && periodChip(period, t)];
  if (one) {
    const { sessions, classes, stats } = rows.find((row) => row.name === one);
    return {
      text: [t(tr('{name} gave {value} PT sessions {when}.'), { name: one, value: num(sessions.value), when }), compare(sessions.value, sessions.previous || 0, period, f, num)].join(' '),
      rows: [
        { label: t(tr('PT sessions given')), value: num(sessions.value) },
        classes && { label: t(tr('Classes')), value: num(classes.value) },
        { label: t(tr('Active PT clients')), value: num(stats.active) },
        { label: t(tr('Members assigned to them')), value: num(stats.total) },
        { label: t(tr('PT sessions left to give')), value: num(Math.max(0, stats.totalPTSessions - stats.usedPTSessions)) },
      ].filter(Boolean),
      notes,
      chips,
    };
  }
  if (!rows.length) return { text: t(tr('There are no coaches on the team yet.')) };
  const bests = [
    [tr('Most PT sessions: {names}, with {value}.'), ({ sessions }) => sessions?.value],
    [tr('Most classes: {names}, with {value}.'), ({ classes }) => classes?.value],
    [tr('Most members: {names}, with {value}.'), ({ stats }) => stats?.total],
  ].map(([say, valueIn]) => { const best = leader(rows, valueIn, f); return best && t(say, { names: best.names, value: num(best.most) }); });
  const sorted = [...rows].sort((a, b) => (b.sessions?.value || 0) - (a.sessions?.value || 0) || (b.classes?.value || 0) - (a.classes?.value || 0) || (b.stats?.total || 0) - (a.stats?.total || 0));
  return {
    text: [t(tr('PT sessions given {when}: {value}.'), { when, value: num(total) }), compare(total, before || 0, period, f, num), ...bests].filter(Boolean).join(' '),
    rows: sorted.slice(0, SHOWN).map((row) => ({
      label: called(row.name, f),
      value: row.sessions ? t(tr('{count} PT sessions'), { count: num(row.sessions.value) }) : '',
      detail: [row.classes && t(tr('Classes: {count}'), { count: num(row.classes.value) }), row.stats && t(tr('Members: {count}'), { count: num(row.stats.total) })].filter(Boolean).join(' · '),
    })),
    notes: [listed(rows, f), ...notes],
    chips,
  };
}

/** "Will we reach our target": today's average per day carried on to the end of the month. */
function paceOf(total, goal, { from, to, end }, f, money) {
  if (!goal) return f.t(tr('There is no target set for this month.'));
  if (total >= goal) return f.t(tr('Yes, the {goal} target is already reached.'), { goal: money(goal) });
  const expected = (total / daysIn(from, to)) * daysIn(from, end);
  const vars = { goal: money(goal), expected: money(expected), left: money(goal - total) };
  return expected >= goal ? f.t(tr('At this pace, yes: the month would end at {expected}, and the target is {goal}. {left} is left.'), vars) : f.t(tr('At this pace, no: the month would end at {expected}, and the target is {goal}. {left} is left.'), vars);
}

function replyReps({ options, team, one, currency, total, before, goal, rows }, query, f) {
  const { t, num } = f;
  const { period, name } = query;
  if (options) return replyOptions({ options, team }, name, 'rep', f);
  const money = (value) => f.money(value, currency);
  const now = isThisMonth(period);
  const when = f.when(period);
  const targetOf = ({ target, stats }) => t(tr('{share} of the {target} target'), { share: f.percent(stats.monthlyRevenue / target), target: money(target) });
  const shown = one ? rows.filter((row) => row.name === one) : rows;
  const targets = shown.filter(({ target }) => target);
  const notes = [
    t(tr('Packages and drop-ins, after refunds. PT packs and the shop are not counted.')),
    now && targets.some(({ stats, money: own }) => Math.round(stats.monthlyRevenue) !== Math.round(own?.value ?? stats.monthlyRevenue)) && t(tr('A sales manager’s target counts the whole team’s sales.')),
    !now && targets.length > 0 && t(tr('Targets are only known for this month.')),
    now && f.oneBranch && targets.length > 0 && t(tr('Targets are for all branches, but these sales are from one branch. Select all branches to compare them.')),
    query.pace && now && !f.oneBranch && goal > total && t(tr('The pace is the average per day so far this month. Busy days later can change it.')),
    impliedNote(query, t),
  ];
  const chips = [period.unit !== 'range' && periodChip(period, t)];
  if (one) {
    const [row] = shown;
    return {
      text: [t(tr('{name} sold {value} {when}.'), { name: one, value: money(row.money.value), when }), compare(row.money.value, row.money.previous || 0, period, f, money)].join(' '),
      rows: [
        { label: t(tr('Number of sales')), value: num(row.sales.value) },
        { label: t(tr('Renewals')), value: num(row.renewals.value) },
        row.joined && { label: t(tr('New people added')), value: num(row.joined.value) },
        now && { label: t(tr('Target')), value: row.target ? targetOf(row) : t(tr('None')) },
        { label: t(tr('Active members now')), value: num(row.stats.active) },
        { label: t(tr('Everyone assigned to them')), value: num(row.stats.total) },
      ].filter(Boolean),
      notes,
      chips,
    };
  }
  if (!rows.length) return { text: t(tr('There is no one on the sales team yet.')) };
  const best = leader(rows, (row) => row.money?.value, f);
  const most = leader(rows, ({ stats }) => stats?.total, f);
  const reached = targets.filter(({ stats, target }) => stats.monthlyRevenue >= target).length;
  const sorted = [...rows].sort((a, b) => (b.money?.value || 0) - (a.money?.value || 0));
  return {
    text: [
      query.pace && now && !f.oneBranch && paceOf(total, goal, period, f, money),
      t(tr('The sales team sold {value} {when}.'), { value: money(total), when }),
      compare(total, before || 0, period, f, money),
      best && t(tr('The best seller is {names}, with {value}.'), { names: best.names, value: money(best.most) }),
      most && t(tr('Most members: {names}, with {value}.'), { names: most.names, value: num(most.most) }),
      now && targets.length > 0 && t(tr('{count} of {total} reached their target.'), { count: num(reached), total: num(targets.length) }),
    ].filter(Boolean).join(' '),
    rows: sorted.slice(0, SHOWN).map((row) => ({
      label: called(row.name, f),
      value: row.money ? money(row.money.value) : '',
      detail: [row.sales && t(tr('Sales: {count}'), { count: num(row.sales.value) }), row.stats && t(tr('Members: {count}'), { count: num(row.stats.total) }), now && row.target > 0 && targetOf(row)].filter(Boolean).join(' · '),
    })),
    notes: [listed(rows, f), ...notes],
    chips,
  };
}

// Receptionists and reps may load these lists for a dropdown. The numbers follow the pt table of POST /bot/data.
const COACH_READERS = ['Owner', 'General Manager', 'Sales Manager', 'Head Coach', 'Accountant'];
const MEMBER_LISTS = ['/members', '/sales/members', '/coach/members'];

export const TEAM = [
  {
    id: 'data.coach-team',
    title: tr('Coaches’ statistics'),
    route: ['/coach/team', '/owner/teams'],
    allowed: ({ user, hasFeature }) => COACH_READERS.includes(user?.role) && ['coaching', 'pt_tracking', 'members'].every(hasFeature) && MEMBER_LISTS.some((route) => canSeeRoute(user, hasFeature, route)),
    fetch: fetchCoaches,
    reply: replyCoaches,
    next: ['data.sales-team', 'data.adherence'],
  },
  {
    id: 'data.sales-team',
    title: tr('Sales team statistics'),
    route: '/sales/team',
    allowed: (ctx) => canOpen('/sales/team')(ctx) && canOpen('/sales/targets')(ctx),
    fetch: fetchReps,
    reply: replyReps,
    next: ['data.coach-team', 'data.revenue'],
  },
];
export const TEAM_ID = { coach: 'data.coach-team', rep: 'data.sales-team' };
