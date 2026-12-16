/**
 * Questions about the person's own work: their sales, clients, classes and tasks, and the shop's sales and stock.
 * Same shape as the entries in answers.js. Each one counts what its page counts. A rep has no page with their month,
 * so that one counts what their manager sees on the Sales Team page.
 */
import { canSeeRoute } from '../lib/canSeeRoute.js';
import { tr } from '../i18n/translate.js';
import { canOpen, compare, periodChip, QUIET } from './answers.js';
import { addDays, daysIn } from './period.js';

const SHOWN = 5;
const isRole = (...roles) => ({ user }) => roles.includes(user?.role);
const both = (...checks) => (ctx) => checks.every((check) => check(ctx));
const TODAY = { unit: 'day', offset: 0 };

/** These only exist as of now. "My tasks today" means now, so only other dates get the note. */
export const onlyNow = ({ period, implied }, { t }) => !implied && !(period.unit === 'day' && !period.offset) && t(tr('I only have this as it is now, not for other dates.'));

// ── My sales ─────────────────────────────────────────────────────────────────

async function fetchMySales(api, { period }, { user }) {
  if (period.unit === 'month') {
    const { data } = await api.getMySalesRevenue(QUIET);
    const month = (from) => data.monthlyBreakdown.find((row) => row.month === from.slice(0, 7));
    const now = month(period.from);
    if (now) return { currency: data.currency, current: !period.offset, value: now.revenue, count: now.salesCount, dropIns: data.currentMonthDropInRevenue, target: user.monthlyTarget || 0, last: month(period.prevFrom)?.revenue };
  }
  const sales = async (dateFrom, dateTo) => (await api.getSalesMySubscriptions({ dateFrom, dateTo }, QUIET)).data;
  const [now, before] = await Promise.all([sales(period.from, period.to), sales(period.prevFrom, period.prevTo)]);
  return { packagesOnly: true, value: now.totalRevenue, count: now.count, last: before.totalRevenue };
}

function replyMySales({ currency, current, packagesOnly, value, count, dropIns, target, last }, { period }, f) {
  const { t } = f;
  const money = (amount) => f.money(amount, currency);
  const text = t(tr('You sold {value} {when}. Number of sales: {count}.'), { value: money(value), when: f.when(period), count: f.num(count) });
  let more = !current && last != null && compare(value, last, period, f, money);
  if (current && target) {
    more = value >= target
      ? t(tr('You reached your target of {target}.'), { target: money(target) })
      : t(tr('That is {share} of your {target} target. {left} to go.'), { share: f.percent(value / target), target: money(target), left: money(target - value) });
  }
  return {
    text: [text, more].filter(Boolean).join(' '),
    rows: current ? [
      { label: t(tr('Packages')), value: money(value - dropIns) },
      { label: t(tr('Drop-ins')), value: money(dropIns) },
      last != null && { label: t(tr('All of last month')), value: money(last) },
    ].filter(Boolean) : [],
    notes: [
      current && !target && t(tr('You have no monthly target set.')),
      packagesOnly && t(tr('This is packages only. Drop-ins are counted when you ask about a whole month.')),
      t(tr('Refunds are taken off. A package counts on the day it starts.')),
    ],
    chips: [periodChip(period, t)],
  };
}

// ── My clients ───────────────────────────────────────────────────────────────

async function fetchMyClients(api, _query, { user, hasFeature }) {
  // Counts are for every client. The total is only the active ones without a plan, as data.no-plan has it.
  const [{ data: { stats } }, clients] = await Promise.all([
    api.getMyCoachStats(QUIET),
    // A Head Coach gets every coach's clients without coachId.
    canSeeRoute(user, hasFeature, '/coach/clients') ? api.getCoachingClients({ coachId: user._id || user.id, status: 'active', flag: 'no_plan', limit: 1 }) : null,
  ]);
  return { stats, counts: clients?.data.counts || null, noPlan: clients?.data.total };
}

function replyMyClients({ stats, counts, noPlan }, query, f) {
  const { t, num } = f;
  const active = counts ? counts.total : stats.active;
  return {
    text: active ? t(tr('Your active PT clients: {count}.'), { count: num(active) }) : t(tr('You have no active PT clients.')),
    rows: [
      counts && { label: t(tr('PT ends within 7 days')), value: num(counts.pt_ending || 0) },
      counts && { label: t(tr('Active clients with no plan')), value: num(noPlan) },
      { label: t(tr('All members assigned to you')), value: num(stats.total) },
      { label: t(tr('PT sessions left to give')), value: num(Math.max(0, stats.totalPTSessions - stats.usedPTSessions)) },
      { label: t(tr('PT sessions you gave this month')), value: num(stats.monthlyPTSessions) },
    ].filter(Boolean),
    notes: [onlyNow(query, f)],
  };
}

// ── My classes ───────────────────────────────────────────────────────────────

const MAX_CLASS_DAYS = 7; // the API gives one day at a time
const CLASSES_SHOWN = 10;

async function fetchMyClasses(api, { period }, { today }) {
  let { from, to } = period;
  const cut = daysIn(from, to) > MAX_CLASS_DAYS;
  if (cut) {
    if (from < today && today <= to) from = today;
    if (daysIn(from, to) > MAX_CLASS_DAYS) to = addDays(from, MAX_CLASS_DAYS - 1);
  }
  const dates = Array.from({ length: daysIn(from, to) }, (_, i) => addDays(from, i));
  const days = await Promise.all(dates.map((date) => api.getMyClasses({ date }, QUIET)));
  return { from, to, cut, classes: days.flatMap(({ data }) => data.classes) };
}

function replyMyClasses({ from, to, cut, classes }, _query, f) {
  const { t } = f;
  const rows = classes.slice(0, CLASSES_SHOWN);
  const vars = { count: f.num(classes.length), dates: f.dates({ from, to }) };
  return {
    text: classes.length ? t(tr('Your classes: {count} ({dates}).'), vars) : t(tr('You have no classes ({dates}).'), vars),
    rows: rows.map(({ session, location, startAt, checkedInCount, bookedCount, capacity }) => ({
      // Classes at every branch are listed, whichever branch is selected.
      label: [session?.name, f.branch && location?.name].filter(Boolean).join(' · '),
      value: t(tr('{time}, {booked} of {places} booked'), { time: f.moment(startAt), booked: f.num((checkedInCount || 0) + (bookedCount || 0)), places: f.num(capacity || 0) }),
    })),
    notes: [
      cut && t(tr('I can list at most 7 days at a time.')),
      classes.length > rows.length && t(tr('Showing {n} of {total}.'), { n: f.num(rows.length), total: f.num(classes.length) }),
      t(tr('PT sessions have no set time in Forma, so they are not listed.')),
    ],
    chips: [t(tr('And tomorrow?')), t(tr('And this week?'))],
  };
}

// ── My tasks ─────────────────────────────────────────────────────────────────

const fetchMyTasks = async (api) => (await api.getAssignedTaskHistory({}, QUIET)).data.history.map(({ member, status, assignedAt, completedAt }) => ({ name: member.name, status, assignedAt, completedAt }));

function replyMyTasks(tasks, query, f) {
  const { t } = f;
  const waiting = tasks.filter(({ status }) => status === 'pending').sort((a, b) => new Date(a.assignedAt) - new Date(b.assignedAt));
  const day = (value) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date(value));
  const done = tasks.filter(({ completedAt }) => completedAt && day(completedAt) === f.today).length;
  const text = waiting.length ? t(tr('Tasks waiting for you: {count}.'), { count: f.num(waiting.length) }) : t(tr('You have no tasks waiting.'));
  return {
    text: waiting.length > SHOWN ? `${text} ${t(tr('The oldest ones:'))}` : text,
    rows: waiting.slice(0, SHOWN).map(({ name, assignedAt }) => ({ label: name, value: t(tr('given {date}'), { date: f.day(assignedAt) }) })),
    notes: [done > 0 && t(tr('You finished {count} today.'), { count: f.num(done) }), onlyNow(query, f)],
  };
}

// ── The shop ─────────────────────────────────────────────────────────────────

const SALES_PAGE = 100; // the most the API gives at once
const MAX_SALES_PAGES = 20;

async function fetchShopSales(api, { period: { from, to } }) {
  const sales = [];
  let total = 0;
  for (let page = 1; page <= MAX_SALES_PAGES; page += 1) {
    const { data } = await api.getRetailSales({ dateFrom: from, dateTo: to, page, limit: SALES_PAGE }, QUIET);
    sales.push(...data.sales);
    total = data.pagination.total;
    if (!data.sales.length || sales.length >= total) break;
  }
  const products = {};
  for (const { name, qty, refundedQty } of sales.flatMap(({ items }) => items)) products[name] = (products[name] || 0) + qty - refundedQty;
  return {
    total,
    counted: sales.length,
    value: sales.reduce((sum, sale) => sum + sale.total - sale.refundedTotal, 0),
    products: Object.entries(products).filter(([, sold]) => sold > 0).sort(([, a], [, b]) => b - a).slice(0, SHOWN),
  };
}

function replyShopSales({ total, counted, value, products }, { period }, f) {
  const { t } = f;
  const when = f.when(period);
  return {
    text: total ? t(tr('The shop sold {value} {when}. Receipts: {count}.'), { value: f.money(value), when, count: f.num(counted) }) : t(tr('The shop sold nothing {when}.'), { when }),
    rows: products.map(([name, sold]) => ({ label: name, value: t(tr('{n} sold'), { n: f.num(sold) }) })),
    notes: [
      total > counted && t(tr('There are {total} receipts, and I only counted the latest {count}. Ask for fewer days to get the full number.'), { total: f.num(total), count: f.num(counted) }),
      total > 0 && t(tr('Refunds are taken off the day of the sale. The vendors’ share is included.')),
    ],
    chips: [periodChip(period, t)],
  };
}

const fetchShopStock = async (api) => (await api.getRetailProducts({ lowStock: 'true', active: 'true' }, QUIET)).data.products.map(({ name, stockQty }) => ({ name, left: stockQty }));

function replyShopStock(products, query, f) {
  const { t } = f;
  const low = [...products].sort((a, b) => a.left - b.left);
  const out = low.filter(({ left }) => left <= 0).length;
  const text = low.length ? t(tr('Products running low: {count}. Out of stock: {out}.'), { count: f.num(low.length - out), out: f.num(out) }) : t(tr('No product is running low.'));
  return {
    text: f.branch ? `${text} (${f.branch})` : text,
    rows: low.slice(0, CLASSES_SHOWN).map(({ name, left }) => ({ label: name, value: left > 0 ? t(tr('{n} left'), { n: f.num(left) }) : t(tr('Out of stock')) })),
    notes: [
      low.length > CLASSES_SHOWN && t(tr('Showing {n} of {total}.'), { n: f.num(CLASSES_SHOWN), total: f.num(low.length) }),
      t(tr('Only products that track their stock are checked.')),
      onlyNow(query, f),
    ],
  };
}

const coachOnly = isRole('Coach', 'Head Coach');

export const OWN = [
  { id: 'data.my-sales', title: tr('My sales and target'), route: ['/sales/subscriptions', '/sales/dashboard'], allowed: both(isRole('Sales'), canOpen('/sales/dashboard')), fetch: fetchMySales, reply: replyMySales, defaultPeriod: { unit: 'month', offset: 0 }, next: ['data.my-tasks'] },
  { id: 'data.my-clients', title: tr('My PT clients'), route: ['/coach/clients', '/coach/members'], allowed: both(coachOnly, canOpen('/coach/dashboard')), fetch: fetchMyClients, reply: replyMyClients, next: ['data.adherence', 'data.no-plan', 'data.my-sessions', 'data.expiring'] },
  { id: 'data.my-sessions', title: tr('My classes'), route: '/coach/classes', allowed: both(coachOnly, ({ hasSessions }) => hasSessions, canOpen('/coach/classes')), fetch: fetchMyClasses, reply: replyMyClasses, defaultPeriod: TODAY, ahead: true },
  { id: 'data.my-tasks', title: tr('Tasks waiting for me'), route: '/tasks/assigned', allowed: canOpen('/tasks/assigned'), fetch: fetchMyTasks, reply: replyMyTasks },
  { id: 'data.shop-sales', title: tr('What the shop sold'), route: '/retail/sales', allowed: canOpen('/retail/sales'), fetch: fetchShopSales, reply: replyShopSales, defaultPeriod: TODAY, next: ['data.shop-stock'] },
  { id: 'data.shop-stock', title: tr('Low stock'), route: ['/retail/products', '/retail/pos'], allowed: canOpen('/retail/sales'), fetch: fetchShopStock, reply: replyShopStock, next: ['data.shop-sales'] },
];
