/**
 * What one person paid and which days they came: "when did Ahmed pay", "how many times did Sara come last month".
 * person.js reads the question and finds the person. Both lists come from the profile it already loads.
 */
import { tr } from '../i18n/translate.js';
import { periodChip } from './answers.js';
import { VALUES } from './custom.js';

const SHOWN = 10;
const LOG_LIMIT = 100; // GET /members/:id/profile sends only the latest records
const FULL = { day: 'numeric', month: 'short', year: 'numeric' };
const dayOf = (at) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date(at));
const during = (period) => ({ at }) => !period || (dayOf(at) >= period.from && dayOf(at) <= period.to);
const newest = (a, b) => new Date(b.at) - new Date(a.at);
// As METHODS in Backend/src/services/botData.js.
const METHODS = { cash: 'cash', visa: 'card', card: 'card', instapay_bank_transfer: 'instapay', transfer: 'instapay' };

/** Follows loadPayments() in botData.js: a package without payment records was paid when it started. */
function paymentsOf({ member }, period) {
  const paid = [];
  const back = [];
  const add = (list, at, money, row) => at && Number(money) > 0 && list.push({ at, money: Number(money), ...row });
  for (const sub of member.subscriptions || []) {
    const item = sub.packageSnapshot?.name || sub.package?.name || '';
    const ledger = sub.paymentPlan?.payments || [];
    if (ledger.length) for (const { at, amount, method } of ledger) add(paid, at, amount, { item, method: METHODS[method] });
    else add(paid, sub.startDate, sub.pricePaid, { item });
    add(back, sub.refundedAt, sub.refundAmount, { item });
  }
  for (const pack of member.pt_subscriptions || []) {
    add(paid, pack.createdAt, pack.pricePaid, { sessions: pack.sessions });
    add(back, pack.refundedAt, pack.refundAmount, {});
  }
  return { paid: paid.filter(during(period)).sort(newest), back: back.filter(during(period)) };
}

function visitsOf({ member, stats = {} }, period) {
  const logs = (member.userlog || []).map((log) => ({ ...log, at: log.createdAt }));
  const days = new Map();
  for (const { type, text, at, sessionName } of logs.filter(during(period)).sort(newest)) {
    const kind = { 'check-in': 'visit', 'pt-session': 'pt' }[type] || (type === 'other' && text?.startsWith('Open gym drop-in') && 'drop-in');
    if (kind) days.set(dayOf(at), [...(days.get(dayOf(at)) || []), sessionName || kind]);
  }
  return {
    days: [...days].map(([date, kinds]) => ({ date, kinds: [...new Set(kinds)] })),
    // Days before the oldest record sent are not known.
    cut: logs.length >= LOG_LIMIT && !logs.some(({ at }) => dayOf(at) < period.from),
    all: { checkIns: stats.totalCheckIns || 0, pt: stats.totalPTSessions || 0 },
  };
}

const sumOf = (rows) => rows.reduce((sum, { money }) => sum + money, 0);

function replyPayments({ paid, back }, { name, id, owes }, { period }, f) {
  const { t, num, money } = f;
  const vars = { name, id, total: money(sumOf(paid)), dates: period && f.dates(period) };
  let text = period ? t(tr('{name} ({id}) paid {total} ({dates}).'), vars) : t(tr('{name} ({id}) paid {total} in total.'), vars);
  if (!paid.length) text = period ? t(tr('I found no payments from {name} ({id}) in these dates: {dates}.'), vars) : t(tr('I found no payments from {name} ({id}).'), vars);
  return {
    text,
    rows: [
      ...paid.slice(0, SHOWN).map(({ at, money: amount, item, sessions, method }) => ({
        label: f.day(at, FULL),
        value: money(amount),
        detail: [sessions ? t(tr('{count} PT sessions'), { count: num(sessions) }) : item, method && t(VALUES[method])].filter(Boolean).join(t(', ')),
      })),
      ...(owes ? [{ label: t(tr('Still to pay')), value: money(owes) }] : []),
    ],
    notes: [
      paid.length > SHOWN && t(tr('Showing {n} of {total}.'), { n: num(SHOWN), total: num(paid.length) }),
      back.length > 0 && t(tr('{amount} was given back as a refund. It is not taken off here.'), { amount: money(sumOf(back)) }),
      t(tr('This counts packages and PT packs, not drop-ins or the shop.')),
    ],
  };
}

function replyVisits({ days, cut, all }, { name, id }, { period, implied }, f) {
  const { t, num } = f;
  const vars = { name, id, count: num(days.length), dates: f.dates(period) };
  const kinds = { visit: t(tr('Check-in')), pt: t(tr('PT session')), 'drop-in': t(tr('Open gym drop-in')) };
  return {
    text: cut ? t(tr('Days {name} ({id}) came: at least {count} ({dates}).'), vars) : t(tr('Days {name} ({id}) came: {count} ({dates}).'), vars),
    rows: days.slice(0, SHOWN).map(({ date, kinds: was }) => ({ label: f.date(date), value: was.map((kind) => kinds[kind] || kind).join(t(', ')) })),
    notes: [
      days.length > SHOWN && t(tr('Showing {n} of {total}.'), { n: num(SHOWN), total: num(days.length) }),
      cut && t(tr('I only have their latest records, so earlier days may be missing.')),
      t(tr('Since they joined: {visits} check-ins and {pt} PT sessions.'), { visits: num(all.checkIns), pt: num(all.pt) }),
      implied && t(tr('You did not say which dates, so I used this month. You can ask “and last week?”.')),
    ],
    chips: [periodChip(period, t)],
  };
}

/** show: 'payments' or 'visits'. Each needs the plan feature of its tab on the profile. */
export const HISTORY = {
  payments: { title: tr('Payments'), feature: 'packages', tab: 'packages', of: paymentsOf, reply: replyPayments },
  visits: { title: tr('Visits'), feature: 'checkin', tab: 'checkins', of: visitsOf, reply: replyVisits },
};
