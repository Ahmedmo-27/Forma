/**
 * Questions with no ready answer ("sales per rep", "كام عضوة عندنا"). The AI model turns the words into a spec,
 * POST /bot/data counts it, and this file explains the result in sentences. The AI never sees the numbers.
 * Tables and fields: Backend/src/services/botQuery.js. Every name there needs a label here (custom.test.js checks).
 */
import { tr } from '../i18n/translate.js';
import { compare, impliedNote, periodChip } from './answers.js';
import { daysIn, withDates } from './period.js';

/** now: describes this moment. ahead: can lie in the future, so it is not cut at today. notStarted: past days have no rows. */
export const TABLES = {
  sales: { label: tr('Sales'), routes: ['/sales/targets'] },
  refunds: { label: tr('Refunds'), routes: ['/sales/targets'] },
  payments: { label: tr('Payments'), routes: ['/accounting/contract-history', '/sales/targets'] },
  unpaid: { label: tr('Amounts still due'), routes: ['/accounting/contract-history'], now: true, ahead: true },
  members: { label: tr('People'), routes: ['/members', '/sales/members', '/coach/members'], now: true },
  checkins: { label: tr('Check-ins'), routes: ['/analytics'] },
  pt: { label: tr('PT check-ins'), routes: ['/analytics'] },
  classes: { label: tr('Classes'), routes: ['/sales/schedule', '/checkin'], ahead: true },
  bookings: { label: tr('Class bookings'), routes: ['/app-inbox'], ahead: true },
  waitlist: { label: tr('People on a waitlist'), routes: ['/sales/schedule'], now: true, ahead: true, notStarted: true },
  shop: { label: tr('Products on receipts'), routes: ['/retail/reports'] },
  products: { label: tr('Products'), routes: ['/retail/products'], now: true },
  staff: { label: tr('Staff'), routes: ['/owner/teams'], now: true },
};

export const FIELDS = {
  kind: tr('Type'),
  item: tr('Package or class'),
  rep: tr('Sales rep'),
  member: tr('Member'),
  branch: tr('Branch'),
  renewal: tr('Renewal'),
  money: tr('Money'),
  discount: tr('Discount'),
  reason: tr('Reason'),
  status: tr('Status'),
  gender: tr('Gender'),
  source: tr('Source'),
  coach: tr('Coach'),
  package: tr('Package'),
  blocked: tr('Blocked'),
  class: tr('Class'),
  sessions: tr('PT sessions'),
  places: tr('Places'),
  booked: tr('Booked places'),
  attended: tr('People who attended'),
  product: tr('Product'),
  vendor: tr('Vendor'),
  cashier: tr('Cashier'),
  payment: tr('Payment method'),
  units: tr('Units sold'),
  gymshare: tr('The gym’s share'),
  low: tr('Low stock'),
  stock: tr('Stock'),
  price: tr('Price'),
  staff: tr('Staff member'),
  role: tr('Role'),
  plan: tr('Payment plan'),
  late: tr('Late'),
  age: tr('Age'),
  away: tr('Days since the last visit'),
  agegroup: tr('Age group'),
  owed: tr('Still to pay'),
};

export const VALUES = {
  package: tr('Packages'),
  'pt pack': tr('PT packs'),
  'gym drop-in': tr('Gym drop-ins'),
  'class drop-in': tr('Class drop-ins'),
  yes: tr('Yes'),
  no: tr('No'),
  guest: tr('Guest'),
  active: tr('Active'),
  frozen: tr('Frozen'),
  expired: tr('Expired'),
  male: tr('Male'),
  female: tr('Female'),
  'Social media': tr('Social media'),
  'Walk in': tr('Walk in'),
  'Word of mouth': tr('Word of mouth'),
  referral: tr('Referral'),
  'sales call': tr('Sales call'),
  'data entry': tr('Data entry'),
  others: tr('Others'),
  scheduled: tr('Scheduled'),
  cancelled: tr('Cancelled'),
  waiting: tr('Waiting'),
  held: tr('Place held'),
  reserved: tr('Reserved'),
  confirmed: tr('Confirmed'),
  attended: tr('Attended'),
  no_show: tr('No-show'),
  cash: tr('Cash'),
  card: tr('Visa / card'),
  instapay: tr('InstaPay / bank transfer'),
  wallet: tr('Wallet'),
  unknown: tr('Not recorded'),
  shop: tr('Shop'),
  deposit: tr('Deposit'),
  installments: tr('Installments'),
  'under 18': tr('Under 18'),
  '18-24': tr('18 to 24'),
  '25-34': tr('25 to 34'),
  '35-44': tr('35 to 44'),
  '45-54': tr('45 to 54'),
  '55+': tr('55 and over'),
  Owner: tr('Owner'),
  'General Manager': tr('General Manager'),
  'Sales Manager': tr('Sales Manager'),
  Sales: tr('Sales'),
  Receptionist: tr('Receptionist'),
  Accountant: tr('Accountant'),
  'Head Coach': tr('Head Coach'),
  Coach: tr('Coach'),
  Retail: tr('Retail'),
};
/** Fields with fixed values. Other text is a name someone typed, and is shown as it is. */
const FIXED = ['kind', 'renewal', 'status', 'gender', 'source', 'blocked', 'payment', 'low', 'role', 'plan', 'late', 'agegroup'];
const MONEY = ['money', 'discount', 'gymshare', 'price', 'owed'];
const DATES = { joined: tr('Joined'), ends: tr('Ends'), due: tr('Due'), birthday: tr('Birthday'), date: tr('Date') };
export const PAID_DAY = tr('Money counts on the day it was paid, so this can differ from revenue. Refunds to members are not taken off.');
const DATED = ['day', 'weekday', 'month', 'hour'];

export const routesFor = ({ table }) => TABLES[table].routes;

/** The dates a spec is counted for: typed ones first, then the AI's, then this month. { period: null } means as of now. */
export function specPeriod(spec, typed, today) {
  const { now, ahead, notStarted } = TABLES[spec.table];
  if (now && !spec.from && !spec.dates) return { period: null, implied: false, typedDates: Boolean(typed) };
  const given = spec.from ? { unit: 'range', offset: 0, n: daysIn(spec.from, spec.to), range: { from: spec.from, to: spec.to } } : null;
  // "On friday" can be the next one for a class or an end date. The AI read the sentence, so its dates win there.
  const mayBeAhead = ahead || spec.dates === 'birthday' || (spec.dates === 'ends' && !spec.where?.some(({ value }) => value === 'expired'));
  const base = mayBeAhead && given && typed?.unit === 'dates' ? given : typed || given;
  const period = withDates({ ...(base || { unit: 'month', offset: 0 }), ahead: mayBeAhead }, today);
  if (!period) return { period: null, invalid: true };
  // Classes and end dates can be ahead of today. There is nothing to compare those with yet.
  if (notStarted || spec.dates === 'birthday' || (mayBeAhead && period.end > today)) Object.assign(period, { to: period.end, prevFrom: null, prevTo: null });
  return { period, implied: !base };
}

export async function count(api, spec) {
  const { data } = await api.getBotData(spec, { skipGlobalError: true });
  if (data.failed) throw new Error('The server could not count this');
  return data;
}

function fetchCustom(api, { spec, period }) {
  const { from, to, prevFrom, prevTo } = period || {};
  return count(api, { ...spec, from, to, prevFrom, prevTo });
}

function labelOf(value, field, f) {
  const { t } = f;
  if (value === '' || value == null) return t(tr('Not set'));
  if (field === 'day') return f.date(value);
  if (field === 'month') return f.date(`${value}-01`, { month: 'long', year: 'numeric' });
  if (field === 'weekday') return f.date(`2023-01-0${Number(value) + 1}`, { weekday: 'long' }); // 1 January 2023 was a Sunday
  if (field === 'hour') return `${String(value).padStart(2, '0')}:00`;
  return FIXED.includes(field) && VALUES[value] ? t(VALUES[value]) : String(value);
}

function replyCustom(data, query, f) {
  const { t } = f;
  const { spec, period, implied } = query;
  const { measure, field, by } = spec;
  const join = (list) => list.join(t(', '));
  const adds = measure === 'count' || measure === 'sum';
  const money = !['count', 'unique', 'list'].includes(measure) && MONEY.includes(field);
  const show = (value) => (money ? f.money(value, data.currency) : f.num(value));
  const when = period ? f.when(period) : t(tr('right now'));
  const dateName = spec.dates && spec.dates !== 'date' ? t(DATES[spec.dates]) : null;

  const filters = data.named.map(({ field: name, is, values, more }) => {
    const text = join(values.map((value) => (typeof value === 'number' ? f.num(value) : labelOf(value, name, f))));
    const value = more ? t(tr('{list} and {n} more'), { list: text, n: f.num(more) }) : text;
    const says = { is: tr('{field}: {value}'), not: tr('{field}: not {value}'), over: tr('{field}: over {value}'), under: tr('{field}: under {value}') };
    return t(says[is], { field: t(FIELDS[name]), value });
  });
  if (dateName) filters.push(t(tr('{field}: {value}'), { field: t(tr('Dates')), value: dateName }));
  const notes = [
    filters.length > 0 && t(tr('Counted only: {list}.'), { list: filters.join(' · ') }),
    impliedNote({ implied }, t),
    query.typedDates && t(tr('I only have this as it is now, not for other dates.')),
    !period && f.branch && t(tr('Branch: {branch}.'), { branch: f.branch }),
    spec.table === 'sales' && money && t(tr('This is money from members, PT packs included. The shop is not in it.')),
    spec.table === 'payments' && money && t(PAID_DAY),
    spec.table === 'unpaid' && spec.dates === 'due' && t(tr('This is only what is due in these dates. For older unpaid amounts, ask “who owes money”.')),
    TABLES[spec.table].notStarted && t(tr('Only classes that have not started yet are counted.')),
    data.own && t(tr('This counts your own members only.')),
  ];
  const chips = [period && !spec.dates && period.unit !== 'range' && periodChip(period, t)];

  const missing = data.named.find(({ unknown, is }) => unknown && is === 'is');
  if (missing) {
    return { text: t(tr('I found nothing for {field} “{value}” {when}. Check the name, or try other dates.'), { field: t(FIELDS[missing.field]), value: missing.values[0], when }), notes: notes.slice(1), chips };
  }
  // A plain count of nothing is a real answer: 0.
  if (!data.rows && !data.previous && (by || measure === 'list')) return { text: t(tr('There is nothing to count {when}.'), { when }), notes, chips };
  if (data.value == null) return { text: t(tr('There is nothing to count {when}.'), { when }), notes, chips };

  const name = {
    count: () => t(TABLES[spec.table].label),
    list: () => t(TABLES[spec.table].label),
    unique: () => t(tr('Different ones by {field}'), { field: t(FIELDS[field]) }),
    sum: () => t(FIELDS[field]),
    avg: () => t(tr('Average of {field}'), { field: t(FIELDS[field]) }),
    max: () => t(tr('Highest {field}'), { field: t(FIELDS[field]) }),
    min: () => t(tr('Lowest {field}'), { field: t(FIELDS[field]) }),
  }[measure]();
  const text = [t(tr('{name} {when}: {value}.'), { name, when, value: show(data.value) })];
  if (data.previous != null) text.push(compare(data.value, data.previous, period, f, show));

  if (measure === 'list') {
    const shown = data.list.map(({ label, value }) => {
      if (value === '' || value == null) return { label: label || t(tr('Not set')), value: '' };
      if (spec.field in DATES) return { label, value: f.date(value, { day: 'numeric', month: 'short', year: 'numeric' }) };
      if (typeof value !== 'number') return { label, value: labelOf(value, spec.field, f) };
      return { label, value: MONEY.includes(spec.field) ? f.money(value, data.currency) : f.num(value) };
    });
    if (data.rows > shown.length) notes.push(t(tr('Showing {n} of {total}.'), { n: f.num(shown.length), total: f.num(data.rows) }));
    return { text: text.join(' '), rows: shown, notes, chips };
  }
  if (!by || !data.groups.length) return { text: text.join(' '), notes, chips };

  const label = (group) => labelOf(group.label, by, f);
  const least = spec.order === 'least';
  const { top: first, bottom: last, groups, groupCount } = data;
  const level = groups.filter((group) => group.value === first.value);
  const share = (value) => adds && data.value > 0 && f.percent(value / data.value);
  if (groupCount === 1) text.push(t(tr('All of it is {label}.'), { label: label(first) }));
  else {
    const vars = { label: join(level.map(label)), value: show(first.value) };
    text.push(least ? t(tr('The lowest is {label}, with {value}.'), vars) : t(tr('The highest is {label}, with {value}.'), vars));
    if (level.length === 1 && share(first.value)) text.push(t(tr('That is {share} of the total.'), { share: share(first.value) }));
    const others = groups.filter((group) => group.value === last.value);
    if (groupCount > 2 && groups.length === groupCount && last.value !== first.value && others.length === 1) {
      const end = { label: label(last), value: show(last.value) };
      text.push(least ? t(tr('The highest is {label}, with {value}.'), end) : t(tr('The lowest is {label}, with {value}.'), end));
    }
    if (adds && DATED.includes(by)) text.push(t(tr('The average is {value} for each one listed.'), { value: show(Math.round((data.value / groupCount) * 10) / 10) }));
  }
  if (data.mover && data.previous) {
    const vars = { label: label(data.mover), change: show(Math.abs(data.mover.change)) };
    text.push(data.mover.change > 0 ? t(tr('The biggest change is {label}: up by {change}.'), vars) : t(tr('The biggest change is {label}: down by {change}.'), vars));
  }
  if (groupCount > groups.length) notes.push(t(tr('Showing {n} of {total}.'), { n: f.num(groups.length), total: f.num(groupCount) }));
  if (least || DATED.includes(by)) notes.push(t(tr('Anything with nothing at all is not listed.')));
  return {
    text: text.join(' '),
    rows: groups.map((group) => ({ label: label(group), value: share(group.value) ? `${show(group.value)} (${share(group.value)})` : show(group.value) })),
    notes,
    chips,
  };
}

export const CUSTOM = { id: 'data.custom', title: tr('This data'), route: null, allowed: () => true, fetch: fetchCustom, reply: replyCustom };
