/**
 * How money came in, and what is still unpaid: by members, and to the shop's vendors.
 * Same shape as the entries in answers.js. The first two are counted by POST /bot/data (tables payments and unpaid).
 */
import { canSeeRoute } from '../lib/canSeeRoute.js';
import { tr } from '../i18n/translate.js';
import { canOpen, compare, impliedNote, periodChip, QUIET } from './answers.js';
import { count, PAID_DAY, VALUES } from './custom.js';
import { onlyNow } from './own.js';

const SHOWN = 10;

// ── How people paid ──────────────────────────────────────────────────────────

const ALWAYS = ['cash', 'card', 'instapay']; // shown even at 0: "how much by InstaPay" is answered by the 0

async function fetchPayments(api, { period: { from, to, prevFrom, prevTo } }, { user, hasFeature }) {
  const data = await count(api, { table: 'payments', measure: 'sum', field: 'money', by: 'payment', from, to, prevFrom, prevTo });
  return { ...data, shop: hasFeature('retail') ? canSeeRoute(user, hasFeature, '/retail/reports') : null };
}

function replyPayments({ value, previous, groups, currency, shop }, query, f) {
  const { t } = f;
  const { period } = query;
  const money = (amount) => f.money(amount, currency);
  const paid = Object.fromEntries(groups.map((group) => [group.label, group.value]));
  const methods = [...ALWAYS, 'wallet', 'unknown'].filter((method) => ALWAYS.includes(method) || paid[method]);
  return {
    text: `${t(tr('People paid {value} {when}.'), { value: money(value), when: f.when(period) })} ${compare(value, previous, period, f, money)}`,
    rows: methods.map((method) => {
      const amount = paid[method] || 0;
      return { label: t(VALUES[method]), value: amount ? `${money(amount)} (${f.percent(amount / value)})` : money(0) };
    }),
    notes: [
      paid.unknown > 0 && t(tr('Forma does not record how PT packs were paid, or some older packages.')),
      t(PAID_DAY),
      shop === true && t(tr('The shop is included, with the vendors’ share.')),
      shop === false && t(tr('The shop is not included, because your account cannot see its report.')),
      impliedNote(query, t),
    ],
    chips: [periodChip(period, t)],
  };
}

// ── Who still owes ───────────────────────────────────────────────────────────

async function fetchUnpaid(api) {
  const owed = { table: 'unpaid', measure: 'sum', field: 'owed' };
  const all = await count(api, { ...owed, by: 'late' });
  const late = all.groups.find(({ label }) => label === 'yes')?.value || 0;
  const people = all.value ? await count(api, { ...owed, by: 'member', ...(late && { where: [{ field: 'late', is: 'is', value: 'yes' }] }) }) : { groups: [], groupCount: 0 };
  return { total: all.value, currency: all.currency, late, members: people.groups.map(({ label, value }) => ({ name: label, owed: value })), count: people.groupCount };
}

function replyUnpaid({ total, currency, late, members, count: people }, query, f) {
  const { t } = f;
  const money = (amount) => f.money(amount, currency);
  const vars = { total: money(total), late: money(late), count: f.num(people) };
  let text = t(tr('No member owes anything on a deposit or installments.'));
  if (late) text = t(tr('Members still owe {total}. Past the due date: {late}. Members who are late: {count}.'), vars);
  else if (total) text = t(tr('Members still owe {total}, and none of it is late. Members who owe: {count}.'), vars);
  return {
    text: f.branch ? `${text} (${f.branch})` : text,
    rows: members.map(({ name, owed }) => ({ label: name, value: money(owed) })),
    notes: [
      people > members.length && t(tr('Showing {n} of {total}.'), { n: f.num(members.length), total: f.num(people) }),
      late > 0 && t(tr('Only the late amounts are listed. A member can owe more that is not due yet.')),
      onlyNow(query, f),
    ],
    chips: [total > 0 && t(tr('What is due this month?'))],
  };
}

/** "Installments due this week": the same table, cut to the dates it is due on. Answered by CUSTOM. */
export const DUE = { table: 'unpaid', measure: 'sum', field: 'owed', by: 'member', dates: 'due', order: 'most', where: [] };

// ── What the vendors are owed ────────────────────────────────────────────────

const fetchVendorDues = async (api) => (await api.getRetailPayouts({}, QUIET)).data.vendors.map(({ vendorName, unbilled, pending }) => ({ name: vendorName, unbilled, pending }));

function replyVendorDues(vendors, query, f) {
  const { t } = f;
  const sum = (field) => vendors.reduce((total, vendor) => total + vendor[field], 0);
  const owed = vendors.filter(({ unbilled, pending }) => unbilled + pending > 0).sort((a, b) => b.unbilled + b.pending - a.unbilled - a.pending);
  const [unbilled, pending] = [sum('unbilled'), sum('pending')];
  const text = owed.length
    ? t(tr('You owe the vendors {total}. Not in a payout yet: {unbilled}. In payouts waiting to be paid: {pending}.'), { total: f.money(unbilled + pending), unbilled: f.money(unbilled), pending: f.money(pending) })
    : t(tr('You owe the vendors nothing.'));
  return {
    text: f.branch ? `${text} (${f.branch})` : text,
    rows: owed.slice(0, SHOWN).map((vendor) => ({ label: vendor.name, value: f.money(vendor.unbilled + vendor.pending) })),
    notes: [
      owed.length > SHOWN && t(tr('Showing {n} of {total}.'), { n: f.num(SHOWN), total: f.num(owed.length) }),
      t(tr('This is the vendors’ share of shop sales. Other bills, like rent or supplies, are not recorded in Forma.')),
      onlyNow(query, f),
    ],
  };
}

export const MONEY_ANSWERS = [
  { id: 'data.payments', title: tr('How people paid'), route: ['/accounting/contract-history', '/sales/targets'], allowed: canOpen('/sales/targets'), fetch: fetchPayments, reply: replyPayments, next: ['data.unpaid', 'data.revenue'] },
  { id: 'data.unpaid', title: tr('Who still owes money'), route: '/accounting/contract-history', allowed: canOpen('/sales/targets'), fetch: fetchUnpaid, reply: replyUnpaid, next: ['data.payments'] },
  { id: 'data.vendor-dues', title: tr('What we owe the vendors'), route: '/retail/vendors', allowed: canOpen('/retail/reports'), fetch: fetchVendorDues, reply: replyVendorDues, next: ['data.payments'] },
];
