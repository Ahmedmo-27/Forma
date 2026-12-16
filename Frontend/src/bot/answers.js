/**
 * Questions the bot answers with the gym's own numbers. One entry per question:
 *   allowed(ctx)            whether to offer it. The API still has the last word.
 *   fetch(api, query, ctx)  existing endpoints only. `api` is passed in, so this file stays free of the browser.
 *   reply(data, query, f)   { text, rows, notes, chips }, all translated; { denied } when the API left the card out.
 * query: { period, implied, ahead, parts }. f: createFormat().
 */
import { canSeeRoute } from '../lib/canSeeRoute.js';
import { formatDate, formatDateTime, formatNumber, formatTime } from '../i18n/format.js';
import { tr, translate } from '../i18n/translate.js';
import { EXPIRY_WINDOW_DAYS, FETCH_LIMIT, MAX_PAGES, daysLeft, lastOpenSubscription, sortBySoonestExpiry } from '../pages/sales/salesExpiring.js';
import { daysIn, periodName, previousName } from './period.js';

export const QUIET = { skipGlobalError: true };
const ZONE = 'Africa/Cairo';
const SHOWN = 5;
const MAX_AHEAD = 90; // the members API looks no further

/** branch: what to call the branches counted, or null in a one-branch gym. oneBranch: a single branch is selected. */
export function createFormat({ lang, currency = 'EGP', today, branch = null, oneBranch = false }) {
  const t = (key, vars) => translate(lang, key, vars);
  const num = (value, options) => formatNumber(lang, value, { maximumFractionDigits: 2, ...options });
  const date = (key, options = { weekday: 'short', day: 'numeric', month: 'short' }) => formatDate(lang, `${key}T12:00:00Z`, { timeZone: 'UTC', ...options });
  const dates = ({ from, to }) => {
    const year = from.slice(0, 4) !== today.slice(0, 4) || to.slice(0, 4) !== today.slice(0, 4) ? { year: 'numeric' } : {};
    const weekday = daysIn(from, to) <= 14 ? { weekday: 'short' } : {};
    const last = date(to, { ...weekday, day: 'numeric', month: 'short', ...year });
    if (from === to) return last;
    const month = from.slice(0, 7) === to.slice(0, 7) ? {} : { month: 'short', ...year };
    return `${date(from, { ...weekday, day: 'numeric', ...month })} - ${last}`;
  };
  return {
    t,
    num,
    date,
    today,
    oneBranch,
    branch,
    money: (amount, code = currency) => `${num(Math.round(amount * 100) / 100)} ${code}`,
    percent: (value) => `${num(value * 100, { maximumFractionDigits: 1 })}%`,
    day: (value, options = { day: 'numeric', month: 'short' }) => formatDate(lang, value, { timeZone: ZONE, ...options }),
    /** The time, with the date when it was not today. */
    moment: (value, timeZone = ZONE) => {
      const time = { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' };
      const sameDay = new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date(value)) === today;
      return sameDay ? formatTime(lang, value, time) : formatDateTime(lang, value, { ...time, day: 'numeric', month: 'short' });
    },
    dates,
    /** "Mon 7 - Sun 13 Dec, all branches" */
    span: (period) => [dates(period), branch].filter(Boolean).join(t(', ')),
    /** "last week (Mon 7 - Sun 13 Dec, all branches)" */
    when: (period) => `${periodName(period, t)} (${[dates(period), branch].filter(Boolean).join(t(', '))})`,
  };
}

const fromPiasters = (value) => (Number(value) || 0) / 100;

/** "That is 6,200 EGP more than the week before." */
export function compare(now, before, period, f, show) {
  const change = now - before;
  const vars = { change: show(Math.abs(change)), before: previousName(period, f.t) };
  if (!change) return f.t(tr('That is the same as {before}.'), vars);
  return change > 0 ? f.t(tr('That is {change} more than {before}.'), vars) : f.t(tr('That is {change} less than {before}.'), vars);
}

export function periodChip({ unit, offset }, t) {
  if (unit === 'day') return offset ? t(tr('And today?')) : t(tr('And yesterday?'));
  if (unit === 'week') return offset ? t(tr('And this week?')) : t(tr('And last week?'));
  return unit === 'month' && !offset ? t(tr('And last month?')) : t(tr('And this month?'));
}

export const impliedNote = ({ implied }, t) => implied && t(tr('You did not say which dates, so I used this month. You can ask “and last week?”.'));

// ── Revenue ──────────────────────────────────────────────────────────────────

export const PARTS = {
  packages: { label: tr('Packages'), value: ({ sales }) => sales.subscriptionsRevenue },
  pt: { label: tr('PT packs'), value: ({ sales }) => sales.ptPacksRevenue },
  gymDropIns: { label: tr('Gym drop-ins'), value: ({ sales }) => sales.gymDropInsRevenue },
  classDropIns: { label: tr('Class drop-ins'), value: ({ sales }) => sales.classDropInsRevenue },
  shop: { label: tr('Shop (the gym’s share)'), short: tr('the shop'), value: ({ shop }) => shop.gymShare },
  vendors: { label: tr('The vendors’ share of the shop'), short: tr('the vendors’ share'), value: ({ shop }) => shop.vendorShare },
};
export const DEFAULT_PARTS = ['packages', 'pt', 'gymDropIns', 'classDropIns', 'shop'];
const SHOP_PARTS = ['shop', 'vendors'];

async function fetchRevenue(api, { period }, { user, hasFeature }) {
  let shop = 'none';
  if (hasFeature('retail')) shop = canSeeRoute(user, hasFeature, '/retail/reports') ? 'ok' : 'refused';
  const sales = async (from, to) => (await api.getSalesManagerRevenue({ from, to }, QUIET)).data;
  const shopTotals = async (dateFrom, dateTo) => {
    if (shop !== 'ok') return null;
    try {
      return (await api.getRetailSummary({ dateFrom, dateTo }, QUIET)).data.totals;
    } catch (error) {
      // Anything but a refusal fails the whole answer: a total without the shop would look complete.
      if (error?.response?.status !== 403) throw error;
      shop = 'refused';
      return null;
    }
  };
  const [now, before, nowShop, beforeShop] = await Promise.all([
    sales(period.from, period.to),
    sales(period.prevFrom, period.prevTo),
    shopTotals(period.from, period.to),
    shopTotals(period.prevFrom, period.prevTo),
  ]);
  return {
    currency: now.currency,
    shop,
    now: { sales: now.range, shop: nowShop },
    before: { sales: before.range, shop: beforeShop },
  };
}

function replyRevenue(data, query, f) {
  const { t } = f;
  const wanted = query.parts || DEFAULT_PARTS;
  const counted = (part) => data.shop === 'ok' || !SHOP_PARTS.includes(part);
  const parts = Object.keys(PARTS).filter((part) => wanted.includes(part) && counted(part));
  const missing = DEFAULT_PARTS.filter((part) => !wanted.includes(part) && counted(part));
  const extra = parts.includes('vendors');
  const shopNote = !wanted.every(counted) && (data.shop === 'refused'
    ? t(tr('The shop is not included, because your account cannot see its report.'))
    : query.parts?.includes('vendors') && t(tr('This gym does not use the shop in Forma.')));
  if (!parts.length) {
    return { text: t(tr('There is nothing left to count. Say “reset” to count everything again.')), notes: [shopNote], chips: [t(tr('Reset'))] };
  }

  const money = (amount) => f.money(amount, data.currency);
  const total = (side) => Math.round(parts.reduce((sum, part) => sum + (Number(PARTS[part].value(side)) || 0), 0) * 100) / 100;
  const value = total(data.now);
  let hint = tr('Refunds are already taken off. You can say “remove the PT packs”.');
  if (data.shop === 'ok') hint = parts.includes('shop') ? tr('Refunds are already taken off. You can say “remove the shop” or “add the vendors’ share”.') : tr('Refunds are already taken off. You can say “add the shop”.');
  const names = (list) => list.map((part) => t(PARTS[part].short || PARTS[part].label)).join(t(', '));
  const vars = { value: money(value), when: f.when(query.period) };
  let text;
  if (!missing.length && !extra) text = t(tr('The gym made {value} {when}.'), vars);
  else if (!missing.length) text = t(tr('With the vendors’ share: {value} {when}.'), vars);
  else if (parts.length <= missing.length) text = t(tr('Only {parts}: {value} {when}.'), { ...vars, parts: parts.map((part) => t(PARTS[part].label)).join(t(', ')) });
  else if (!extra) text = t(tr('Without {parts}: {value} {when}.'), { ...vars, parts: names(missing) });
  else text = t(tr('Counting only the parts below: {value} {when}.'), vars);

  return {
    text: `${text} ${compare(value, total(data.before), query.period, f, money)}`,
    rows: parts.map((part) => ({ label: t(PARTS[part].label), value: money(PARTS[part].value(data.now)) })),
    notes: [
      impliedNote(query, t),
      shopNote,
      f.oneBranch && parts.includes('pt') && t(tr('PT packs are sold without a branch. They count here when the member bought a package at this branch.')),
      t(hint),
    ],
    chips: [
      periodChip(query.period, t),
      (missing.length > 0 || extra) && t(tr('Reset')),
      parts.includes('shop') && !extra && t(tr('Without the shop')),
      t(tr('What is counted?')),
    ],
  };
}

const replyCounted = (_data, _query, { t }) => ({
  text: t(tr('Revenue counts packages, PT packs, gym drop-ins, class drop-ins and the gym’s share of shop sales. Refunds are taken off.')),
  notes: [
    t(tr('The shop counts only the gym’s share. The rest is owed to the vendors; say “add the vendors’ share” to include it.')),
    t(tr('A package counts with the money recorded on the sale, on the day the package starts. An instalment paid last week on an older package counts in the older week.')),
  ],
});

// ── Analytics page ───────────────────────────────────────────────────────────

async function fetchDashboard(api, { period: { from, to, prevFrom, prevTo } }) {
  const { data } = await api.getBiDashboard({ from, to, prevFrom, prevTo }, QUIET);
  // An older server ignores the dates and would answer for this month.
  if (!data.empty && !data.range) throw new Error('The server does not support dates yet');
  return data;
}

const NOT_ENOUGH = tr('There is not enough data yet to answer that.');
const countedUpTo = (data, f) => data.asOf && f.t(tr('Counted up to {time}.'), { time: f.moment(data.asOf, data.timezone) });

/** The desk checks people in but has no Analytics page: the same check-ins, counted by POST /bot/data. */
async function fetchCheckIns(api, query, ctx) {
  if (canOpen('/analytics')(ctx)) return fetchDashboard(api, query);
  const { from, to, prevFrom, prevTo } = query.period;
  const { data } = await api.getBotData({ table: 'checkins', measure: 'count', from, to, prevFrom, prevTo }, QUIET);
  if (data.failed) throw new Error('The server could not count this');
  return { counted: data };
}

/** How much of a period the daily counts cover: { missing } when there is nothing to show. */
function coverage(data, period, f) {
  if (data.empty) return { missing: { text: f.t(NOT_ENOUGH) } };
  const { range } = data;
  const counted = data.localDate <= period.to && countedUpTo(data, f);
  if (!range.days) {
    return {
      missing: {
        text: f.t(tr('Not enough data yet {when}.'), { when: f.when(period) }),
        notes: [period.to < range.firstDay ? f.t(tr('The daily counts start on {date}.'), { date: f.date(range.firstDay) }) : counted],
      },
    };
  }
  const expected = daysIn(period.from, period.to);
  const full = range.days >= expected;
  return {
    comparable: full && range.prevDays >= daysIn(period.prevFrom, period.prevTo),
    notes: [
      !full && f.t(tr('Forma has counts for {count} of these {total} days, so this is not the full number.'), { count: f.num(range.days), total: f.num(expected) }),
      counted,
    ],
  };
}

const UNITS = {
  count: { read: Number, show: (value, f) => f.num(value) },
  piasters: { read: fromPiasters, show: (value, f) => f.money(value) },
  rate: { read: Number, show: (value, f) => f.percent(value), change: (value, f) => f.t(tr('{n} points'), { n: f.num(value * 100, { maximumFractionDigits: 1 }) }) },
};

function replyKpi({ kpi, say, about, rate }) {
  return (data, query, f) => {
    const { t } = f;
    const { period } = query;
    if (data.counted) {
      const { value, previous } = data.counted;
      return {
        text: `${t(say, { value: f.num(value), when: f.when(period) })} ${compare(value, previous, period, f, f.num)}`,
        notes: [impliedNote(query, t), about && t(about)],
        chips: [periodChip(period, t)],
      };
    }
    const card = data.kpis?.find((row) => row.key === kpi);
    if (!data.empty && !card) return { denied: true };
    const chips = [periodChip(period, t)];
    const cover = coverage(data, period, f);
    if (cover.missing) return { ...cover.missing, chips };
    if (card.value == null && kpi === 'distinctVisitors') {
      return { text: t(tr('I can only tell different people apart for one day at a time. Check-ins count every visit, for any dates.')), chips: [t(tr('And yesterday?'))] };
    }
    if (card.value == null) {
      return {
        text: t(tr('Not enough data yet {when}. At least {min} memberships must have ended; {count} did.'), { when: f.when(period), min: card.rate?.min ?? 20, count: card.rate?.sample ?? 0 }),
        notes: cover.notes,
        chips,
      };
    }
    const { read, show, change = show } = UNITS[card.unit];
    const value = read(card.value);
    return {
      text: [
        t(say, { value: show(value, f), when: f.when(period) }),
        cover.comparable && card.previous != null && compare(value, read(card.previous), period, f, (amount) => change(amount, f)),
        rate && card.rate && !card.rate.insufficient && t(rate, { share: f.percent(card.rate.value) }),
      ].filter(Boolean).join(' '),
      notes: [impliedNote(query, t), about && t(about), ...cover.notes],
      chips,
    };
  };
}

/** For answers that only exist as of now: dates the person typed are answered with a note, not ignored. */
const nowNotes = (data, query, f) => [
  query.period && !query.implied && f.t(tr('I only have this as it is now, not for other dates.')),
  countedUpTo(data, f),
];

function replyActive(data, query, f) {
  if (data.empty) return { text: f.t(NOT_ENOUGH) };
  const card = data.kpis.find((row) => row.key === 'activeMembers');
  if (!card) return { denied: true };
  return { text: f.t(tr('There are {count} active members now.'), { count: f.num(card.value) }), notes: nowNotes(data, query, f) };
}

function replySeries({ key, none, say }) {
  return (data, _query, f) => {
    const { t } = f;
    if (data.empty) return { text: t(NOT_ENOUGH) };
    const points = data.series?.[key];
    if (!points?.length) return { denied: true };
    const { read, show } = UNITS[key.endsWith('Piasters') ? 'piasters' : 'count'];
    const total = points.reduce((sum, point) => sum + read(point.value), 0);
    const best = points.reduce((top, point) => (point.value > top.value ? point : top));
    return {
      text: total
        ? t(say, { date: f.date(best.date), value: show(read(best.value), f), average: show(Math.round((total / points.length) * 10) / 10, f) })
        : t(none),
      notes: [
        t(tr('This always covers the last 30 days counted: {dates}.'), { dates: `${f.date(points[0].date)} - ${f.date(points.at(-1).date)}` }),
        countedUpTo(data, f),
      ],
    };
  };
}

function replyList({ list, none, say, about, value, todayOnly }) {
  return (data, query, f) => {
    const { t } = f;
    if (data.empty) return { text: t(NOT_ENOUGH) };
    const people = data.lists?.[list];
    if (!people) return { denied: true };
    // "Ends today" from yesterday's count would name the wrong people.
    if (todayOnly && data.localDate !== f.today) return { text: t(NOT_ENOUGH), notes: [countedUpTo(data, f)] };
    const count = people.length >= 200 ? t(tr('{n} or more'), { n: f.num(200) }) : f.num(people.length); // the API stops at 200
    return {
      text: people.length ? t(say, { count }) : t(none),
      rows: people.slice(0, SHOWN).map((person) => ({ label: person.name, value: value?.(person, f) || '' })),
      notes: [people.length > 0 && about && t(about), ...nowNotes(data, query, f)],
    };
  };
}

function replyForecast(data, query, f) {
  const { t } = f;
  if (data.empty) return { text: t(NOT_ENOUGH) };
  const { forecast } = data;
  if (!forecast) return { denied: true };
  if (forecast.insufficient || forecast.revenuePiasters == null) {
    return {
      text: t(tr('There is not enough data yet for a renewal forecast. At least 20 memberships must have ended; {count} did.'), { count: f.num(forecast.sample) }),
      notes: nowNotes(data, query, f),
    };
  }
  return {
    text: t(tr('Renewals could bring in about {value}, from {count} memberships that end in the next 14 days.'), { value: f.money(fromPiasters(forecast.revenuePiasters)), count: f.num(forecast.expiring) }),
    notes: [
      t(tr('This is an estimate: memberships ending soon × your renewal rate ({rate}) × the usual renewal price.'), { rate: f.percent(forecast.renewalRate) }),
      countedUpTo(data, f),
    ],
  };
}

const SUMMARY = ['membershipSalesPiasters', 'ptSalesPiasters', 'newJoins', 'activeMembers', 'checkIns', 'renewalRate', 'churnEvents', 'refundsPiasters'];

function replySummary(data, query, f) {
  const { t } = f;
  const { period } = query;
  const chips = [periodChip(period, t), t(tr('How much did the gym make this month?'))];
  const cover = coverage(data, period, f);
  if (cover.missing) return { ...cover.missing, chips };
  const up = [];
  const down = [];
  const rows = SUMMARY.map((key) => data.kpis.find((card) => card.key === key))
    .filter((card) => card && card.value != null)
    .map((card) => {
      const label = t(KPI_TITLES[card.key]);
      if (cover.comparable && card.previous != null && card.value !== card.previous) (card.value > card.previous ? up : down).push(label);
      const { read, show } = UNITS[card.unit];
      return { label, value: show(read(card.value), f) };
    });
  const before = previousName(period, t);
  return {
    text: [
      t(tr('Here is the gym {when}.'), { when: f.when(period) }),
      up.length > 0 && t(tr('Higher than {before}: {list}.'), { before, list: up.join(t(', ')) }),
      down.length > 0 && t(tr('Lower than {before}: {list}.'), { before, list: down.join(t(', ')) }),
    ].filter(Boolean).join(' '),
    rows,
    notes: [impliedNote(query, t), ...cover.notes],
    chips,
  };
}

const GOALS = {
  reduce_churn: tr('Lose fewer members'),
  grow_renewals: tr('Get more renewals'),
  fill_quiet_hours: tr('Fill the quiet hours'),
  raise_pt_utilization: tr('Use more of the PT sessions sold'),
  speed_followup: tr('Follow up with guests faster'),
  raise_conversion: tr('Turn more guests into members'),
  cut_refunds: tr('Give fewer refunds'),
  hit_sales_target: tr('Reach the sales target'),
};

function replyGoals({ suggestions = [] }, query, f) {
  const { t } = f;
  const show = (value, kind) => {
    if (kind === 'rate') return f.percent(value);
    return kind === 'duration' ? t(tr('{n} hours'), { n: f.num(value) }) : f.money(fromPiasters(value));
  };
  const rows = suggestions
    .map((goal) => ({ ...goal, target: goal.linked ? goal.target : goal.achievable }))
    // The API raises every rate, so it can offer more churn or more refunds as a goal. Leave those out.
    .filter((goal) => GOALS[goal.key] && (goal.direction === 'down' ? goal.target < goal.baseline : goal.target > goal.baseline))
    .slice(0, SHOWN)
    .map((goal) => ({ label: t(GOALS[goal.key]), value: t(tr('{from} now, aim for {to}'), { from: show(goal.baseline, goal.kind), to: show(goal.target, goal.kind) }) }));
  return {
    text: rows.length ? t(tr('These goals fit your recent numbers:')) : t(tr('There is not enough data yet to suggest a goal.')),
    rows,
    notes: [rows.length > 0 && t(tr('You can save a goal on the Analytics page.')), ...nowNotes({}, query, f)],
  };
}

const replyInsights = ({ insights: all = [] }, query, f) => {
  // The same advice can be stored once for the gym and once for a branch.
  const insights = all.filter((insight, index) => all.findIndex((other) => other.title === insight.title) === index);
  return {
    text: insights.length ? f.t(tr('This needs attention first:')) : f.t(tr('Nothing on the Analytics page needs attention right now.')),
    rows: insights.slice(0, 3).map((insight) => ({ label: insight.title, detail: insight.action })), // stored in English by the API
    notes: nowNotes({}, query, f),
  };
};

// ── Expiring memberships ─────────────────────────────────────────────────────

const MEMBER_LISTS = ['/members', '/sales/members', '/coach/members'];

/** Days ahead to look: what was asked, the rest of "this week", or 30. */
function windowFor({ ahead, period, implied }) {
  if (ahead) return Math.min(ahead, MAX_AHEAD);
  if (period && !implied && period.offset === 0 && period.unit !== 'days') return Math.min(daysIn(period.to, period.end) - 1, MAX_AHEAD);
  return EXPIRY_WINDOW_DAYS;
}

async function fetchExpiring(api, query, { user }) {
  const days = windowFor(query);
  const all = [];
  let total = null;
  // The API sorts by ID, so every page is needed to find who ends first (as on the Expiring Soon page).
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const { data } = await api.getAllMembers({ page, limit: FETCH_LIMIT, expiringWithinDays: Math.max(1, days) }, QUIET);
    all.push(...(data.members || []));
    total = data.pagination?.total ?? null;
    if (total == null || !data.members?.length || all.length >= total) break;
  }
  let members = all;
  // A coach's list comes back whole, without the expiry filter; "today" is shorter than the API's one day.
  if (total == null || days === 0) {
    const startOfToday = new Date().setHours(0, 0, 0, 0);
    members = all.filter((member) => {
      const end = lastOpenSubscription(member)?.endDate;
      return member.status === 'active' && end && new Date(end).getTime() >= startOfToday && daysLeft(end) <= days;
    });
    total = members.length;
  }
  return {
    days,
    total,
    own: ['Sales', 'Coach'].includes(user.role) && !user.access?.includes('members'),
    soonest: sortBySoonestExpiry(members).slice(0, SHOWN).map((member) => ({ name: member.name, end: lastOpenSubscription(member)?.endDate })),
  };
}

function replyExpiring({ days, total, own, soonest }, { period, implied, ahead }, f) {
  const { t } = f;
  const vars = { count: f.num(total), n: f.num(days) };
  let text = total ? t(tr('Memberships that end in the next {n} days: {count}.'), vars) : t(tr('No membership ends in the next {n} days.'), vars);
  if (days === 0) text = total ? t(tr('Memberships that end today: {count}.'), vars) : t(tr('No membership ends today.'));
  return {
    text: total > SHOWN ? `${text} ${t(tr('These end first:'))}` : text,
    rows: soonest.map(({ name, end }) => ({ label: name, value: end ? f.day(end) : '' })),
    notes: [
      period && !implied && period.offset < 0 && t(tr('I can only look ahead for this one.')),
      ahead > MAX_AHEAD && t(tr('I can look at most 90 days ahead.')),
      own && t(tr('This counts your own members only.')),
      f.oneBranch && t(tr('These are members whose packages work at {branch}.'), { branch: f.branch }),
    ],
    chips: [days === 14 ? t(tr('And the next 30 days?')) : t(tr('And the next 2 weeks?'))],
  };
}

// ── Classes ──────────────────────────────────────────────────────────────────

const CLASSES_SHOWN = 10;

async function fetchClasses(api, { period: { from, to } }) {
  return (await api.getSchedule({ from, to }, QUIET)).data.slots.map(({ sessionId, startAt, bookedCount, capacity }) => ({ name: sessionId?.name || '', startAt, booked: bookedCount || 0, places: capacity }));
}

function replyClasses(classes, { period }, f) {
  const { t } = f;
  const rows = [...classes].sort((a, b) => new Date(a.startAt) - new Date(b.startAt)).slice(0, CLASSES_SHOWN);
  const vars = { count: f.num(classes.length), dates: f.span(period) };
  return {
    text: classes.length ? t(tr('Classes: {count} ({dates}).'), vars) : t(tr('There are no classes ({dates}).'), vars),
    rows: rows.map(({ name, startAt, booked, places }) => ({ label: name, value: t(tr('{time}, {booked} of {places} booked'), { time: f.moment(startAt), booked: f.num(booked), places: f.num(places) }) })),
    notes: [classes.length > rows.length && t(tr('Showing {n} of {total}.'), { n: f.num(rows.length), total: f.num(classes.length) })],
    chips: [t(tr('And tomorrow?')), t(tr('And this week?'))],
  };
}

// ── Catalog ──────────────────────────────────────────────────────────────────

export const canOpen = (route) => ({ user, hasFeature }) => canSeeRoute(user, hasFeature, route);

/** extra.feature: the plan feature the Analytics API asks for. extra.notFor: roles it leaves the card out for. */
const analytics = (id, title, extra) => ({
  id,
  title,
  route: '/analytics',
  fetch: fetchDashboard,
  ...extra,
  allowed: (ctx) => canOpen('/analytics')(ctx) && (!extra.feature || ctx.hasFeature(extra.feature)) && !extra.notFor?.includes(ctx.user.role),
});
const card = (id, title, options) => analytics(id, title, { ...options, reply: replyKpi(options) });

/**
 * next: other questions to offer after the answer. defaultPeriod: used instead of this month when no dates were typed.
 * ahead: the dates may lie in the future, so they are not cut at today.
 */
export const ANSWERS = [
  { id: 'data.revenue', title: tr('Revenue'), route: '/sales/targets', allowed: canOpen('/sales/targets'), fetch: fetchRevenue, reply: replyRevenue, next: ['data.payments', 'data.new-members'] },
  { id: 'data.counted', title: tr('What revenue counts'), route: '/sales/targets', allowed: canOpen('/sales/targets'), fetch: async () => ({}), reply: replyCounted, next: ['data.revenue'] },
  {
    id: 'data.expiring',
    title: tr('Expiring memberships'),
    route: ['/sales/expiring', ...MEMBER_LISTS],
    allowed: (ctx) => MEMBER_LISTS.some((route) => canOpen(route)(ctx)),
    fetch: fetchExpiring,
    reply: replyExpiring,
  },
  {
    id: 'data.classes',
    title: tr('Class times'),
    route: ['/sales/schedule', '/checkin'],
    // Coaches have My Sessions. GET /schedule is open to everyone else who opens one of these pages.
    allowed: (ctx) => ctx.hasSessions && ctx.hasFeature('packages') && !['Coach', 'Head Coach'].includes(ctx.user.role) && ['/sales/schedule', '/checkin'].some((route) => canOpen(route)(ctx)),
    fetch: fetchClasses,
    reply: replyClasses,
    defaultPeriod: { unit: 'day', offset: 0 },
    ahead: true,
  },
  card('data.new-members', tr('New members'), { kpi: 'newJoins', feature: 'members', say: tr('New members {when}: {value}.'), about: tr('Someone counts as new on the day their first membership starts.'), next: ['data.check-ins'] }),
  {
    ...card('data.check-ins', tr('Check-ins'), { kpi: 'checkIns', feature: 'checkin', say: tr('Check-ins {when}: {value}.'), about: tr('Someone who comes twice counts twice.'), next: ['data.best-check-in-day'] }),
    route: ['/analytics', '/checkin'],
    fetch: fetchCheckIns,
    allowed: (ctx) => ctx.hasFeature('members') && canOpen('/checkin')(ctx),
  },
  card('data.visitors', tr('Members who visited'), { kpi: 'distinctVisitors', feature: 'checkin', notFor: ['Accountant'], say: tr('Different people who checked in {when}: {value}.'), next: ['data.check-ins'] }),
  card('data.membership-sales', tr('Membership sales'), { kpi: 'membershipSalesPiasters', feature: 'members', say: tr('Membership sales were {value} {when}.'), about: tr('This is memberships only, after refunds. Ask “how much did the gym make” for everything.'), next: ['data.best-sales-day'] }),
  card('data.pt-sales', tr('PT sales'), { kpi: 'ptSalesPiasters', feature: 'pt_tracking', say: tr('PT sales were {value} {when}.'), about: tr('Refunds are already taken off.'), next: ['data.pt-sold'] }),
  card('data.pt-sold', tr('PT sessions sold'), { kpi: 'ptSessionsSold', feature: 'pt_tracking', say: tr('PT sessions sold {when}: {value}.'), about: tr('Free sessions that come with a membership are counted too.'), next: ['data.pt-used'] }),
  card('data.pt-used', tr('PT sessions used'), { kpi: 'ptSessionsUsed', feature: 'pt_tracking', say: tr('PT sessions used {when}: {value}.'), next: ['data.pt-expiring'] }),
  card('data.refunds', tr('Refunds'), { kpi: 'refundsPiasters', feature: 'accounting', say: tr('Refunds came to {value} {when}.'), about: tr('A refund counts on the day it was given, not the day of the sale.') }),
  card('data.discounts', tr('Discounts given'), { kpi: 'discountGapPiasters', feature: 'accounting', say: tr('Members paid {value} less than the list price {when}.'), rate: tr('That is {share} of the list price.') }),
  card('data.renewal-rate', tr('Renewal rate'), { kpi: 'renewalRate', feature: 'exec_analytics', defaultPeriod: { unit: 'days', offset: 0, n: 90 }, say: tr('The renewal rate was {value} {when}.'), about: tr('This is the share of ended memberships that started again within 7 days.'), next: ['data.churn'] }),
  card('data.churn', tr('Members who left'), { kpi: 'churnEvents', feature: 'exec_analytics', say: tr('Memberships that ended without a renewal {when}: {value}.'), about: tr('A membership counts here after 7 days without a renewal.'), next: ['data.at-risk'] }),
  card('data.people-added', tr('People added'), { kpi: 'peopleAdded', feature: 'funnels', say: tr('People added to Forma {when}: {value}.'), about: tr('This includes guests, but not people imported from a sheet.'), next: ['data.converted'] }),
  card('data.converted', tr('Guests who became members'), { kpi: 'peopleConverted', feature: 'funnels', say: tr('People added {when} who now have a membership: {value}.'), rate: tr('That is {share} of everyone added.') }),
  analytics('data.active-members', tr('Active members'), { kpi: 'activeMembers', feature: 'members', reply: replyActive, next: ['data.new-members'] }),
  analytics('data.best-sales-day', tr('Best day for sales'), { reply: replySeries({ key: 'membershipSalesPiasters', none: tr('No membership sales in the last 30 days.'), say: tr('The best day for membership sales was {date}, with {value}. The daily average is {average}.') }) }),
  analytics('data.best-check-in-day', tr('Busiest day'), { feature: 'checkin', notFor: ['Accountant'], reply: replySeries({ key: 'checkIns', none: tr('No check-ins in the last 30 days.'), say: tr('The day with the most check-ins was {date}, with {value}. The daily average is {average}.') }) }),
  analytics('data.best-join-day', tr('Best day for new members'), { reply: replySeries({ key: 'newJoins', none: tr('No new members in the last 30 days.'), say: tr('The best day for new members was {date}, with {value}. The daily average is {average}.') }) }),
  analytics('data.forecast', tr('Renewal forecast'), { feature: 'exec_analytics', reply: replyForecast, next: ['data.expiring'] }),
  analytics('data.at-risk', tr('Members who may leave'), {
    feature: 'exec_analytics',
    reply: replyList({
      list: 'atRisk',
      none: tr('No member looks likely to leave right now.'),
      say: tr('Members who may leave: {count}. Some of them:'),
      about: tr('They have not visited for 21 days, or they rarely visit and their membership ends within 14 days.'),
      value: ({ ends }, f) => ends && f.t(tr('ends {date}'), { date: f.day(ends) }),
    }),
    next: ['data.next-steps'],
  }),
  analytics('data.pt-expiring', tr('PT sessions about to expire'), {
    feature: 'pt_tracking',
    reply: replyList({
      list: 'ptExpiring',
      none: tr('No unused PT sessions expire in the next 30 days.'),
      say: tr('Members with unused PT sessions that expire in the next 30 days: {count}. Most sessions first:'),
      value: ({ sessions, expires }, f) => f.t(tr('{n} left, until {date}'), { n: f.num(sessions), date: f.day(expires) }),
    }),
  }),
  analytics('data.freezes-ending', tr('Freezes ending today'), {
    feature: 'members',
    reply: replyList({ list: 'frozenDue', none: tr('No freeze ends today.'), say: tr('Freezes that end today: {count}.'), todayOnly: true }),
  }),
  analytics('data.next-steps', tr('What to do next'), { feature: 'business_intelligence', fetch: async (api) => (await api.getBiInsights(QUIET)).data, reply: replyInsights, next: ['data.goals'] }),
  analytics('data.goals', tr('Suggested goals'), { feature: 'business_intelligence', fetch: async (api) => (await api.suggestBiObjectives(QUIET)).data, reply: replyGoals, next: ['data.next-steps'] }),
  analytics('data.summary', tr('How the gym is doing'), { reply: replySummary, next: ['data.next-steps'] }),
];

const KPI_TITLES = Object.fromEntries(ANSWERS.filter((entry) => entry.kpi).map((entry) => [entry.kpi, entry.title]));
