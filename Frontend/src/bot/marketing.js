/**
 * Birthdays, ages, where people come from and what app notifications reached.
 * Same shape as the entries in answers.js. People are counted by POST /bot/data (table members).
 */
import { canSeeRoute } from '../lib/canSeeRoute.js';
import { tr } from '../i18n/translate.js';
import { canOpen, QUIET } from './answers.js';
import { count, CUSTOM, TABLES, VALUES } from './custom.js';
import { addDays, daysIn } from './period.js';

const PEOPLE = TABLES.members.routes;
const canCount = ({ user, hasFeature }) => hasFeature('members') && PEOPLE.some((route) => canSeeRoute(user, hasFeature, route));
const ownOnly = (own, { t }) => own && t(tr('This counts your own members only.'));

// ── Birthdays ────────────────────────────────────────────────────────────────

const DAYS_AHEAD = 7;

async function fetchBirthdays(api, { period, implied, ahead }, { today }) {
  const dates = implied || ahead ? { from: today, to: addDays(today, ahead || DAYS_AHEAD) } : { from: period.from, to: period.end };
  const [people, ages] = await Promise.all([
    count(api, { table: 'members', measure: 'list', field: 'birthday', dates: 'birthday', order: 'least', ...dates }),
    count(api, { table: 'members', by: 'agegroup' }),
  ]);
  return { ...dates, total: people.value, list: people.list, own: people.own, everyone: ages.value, missing: unknownAge(ages) };
}

const unknownAge = ({ groups }) => groups.find(({ label }) => !label)?.value || 0;

function replyBirthdays({ from, to, total, list, own, everyone, missing }, _query, f) {
  const { t, num } = f;
  const vars = { count: num(total), dates: f.span({ from, to }) };
  return {
    text: total ? t(tr('Birthdays: {count} ({dates}).'), vars) : t(tr('I found no birthdays ({dates}).'), vars),
    rows: list.map(({ label, value }) => ({ label, value: value === f.today ? t(tr('Today')) : f.date(value) })),
    notes: [
      total > list.length && t(tr('Showing {n} of {total}.'), { n: num(list.length), total: num(total) }),
      total > 0 && t(tr('Guests and expired members are in this list too.')),
      missing > 0 && t(tr('{count} of {total} people have no birthdate saved, so I can’t tell you theirs.'), { count: num(missing), total: num(everyone) }),
      ownOnly(own, f),
    ],
    chips: [daysIn(from, to) < 28 && t(tr('And this month?'))],
  };
}

// ── Ages ─────────────────────────────────────────────────────────────────────

const ACTIVE = [{ field: 'status', is: 'is', value: 'active' }];
export const AGE_GROUPS = ['under 18', '18-24', '25-34', '35-44', '45-54', '55+'];

async function fetchAges(api) {
  const [groups, average] = await Promise.all([
    count(api, { table: 'members', by: 'agegroup', where: ACTIVE }),
    count(api, { table: 'members', measure: 'avg', field: 'age', where: ACTIVE }),
  ]);
  return { total: groups.value, missing: unknownAge(groups), groups: groups.groups, average: average.value, own: groups.own };
}

function replyAges({ total, missing, groups, average, own }, query, f) {
  const { t, num } = f;
  const known = total - missing;
  const rows = AGE_GROUPS.map((group) => ({ group, people: groups.find(({ label }) => label === group)?.value || 0 })).filter(({ people }) => people);
  const most = Math.max(...rows.map(({ people }) => people));
  const biggest = rows.filter(({ people }) => people === most);
  return {
    text: known
      ? [t(tr('The average age of your active members is {age}.'), { age: num(Math.round(average)) }), biggest.length === 1 && t(tr('The biggest group is {group}.'), { group: t(VALUES[biggest[0].group]) })].filter(Boolean).join(' ')
      : t(tr('No active member has a birthdate saved, so I can’t tell their ages.')),
    rows: rows.map(({ group, people }) => ({ label: t(VALUES[group]), value: `${num(people)} (${f.percent(people / known)})` })),
    notes: [
      known > 0 && missing > 0 && t(tr('{count} of {total} active members have no birthdate saved, so they are left out.'), { count: num(missing), total: num(total) }),
      f.branch && t(tr('Branch: {branch}.'), { branch: f.branch }),
      ownOnly(own, f),
      !query.implied && t(tr('I only have this as it is now, not for other dates.')),
    ],
  };
}

// ── Where people come from ───────────────────────────────────────────────────

const SOURCES = { table: 'members', measure: 'count', by: 'source', dates: 'joined', order: 'most', where: [] };

// ── App notifications ────────────────────────────────────────────────────────

const fetchPushes = async (api) => (await api.getAppNotifications({ page: 1, limit: 5 }, QUIET)).data.notifications.map(({ en, ar, createdAt, stats }) => ({ title: en?.title || ar?.title, at: createdAt, ...stats }));

function replyPushes(sent, query, f) {
  const { t, num } = f;
  const phones = ({ delivered, devices }) => t(tr('{delivered} of {devices} phones'), { delivered: num(delivered || 0), devices: num(devices || 0) });
  const [last] = sent;
  return {
    text: last ? t(tr('The last app notification reached {phones}.'), { phones: phones(last) }) : t(tr('No app notifications were sent yet.')),
    rows: sent.map((push) => ({ label: push.title, value: phones(push), detail: f.moment(push.at) })),
    notes: last ? [
      t(tr('Reached means it arrived on the phone. Forma does not record who opened it, or what they bought after.')),
      f.oneBranch && t(tr('App notifications go to the whole gym, not to one branch.')),
      !query.implied && t(tr('These are the last ones sent, whatever the dates.')),
    ] : [],
  };
}

// ── Coupons and ads ──────────────────────────────────────────────────────────

const replyCoupons = (_data, _query, { t }) => ({ text: t(tr('Forma does not have coupon codes or ad campaigns for gyms, so I have no results for them. I can tell you about discounts, where new people come from, and app notifications.')) });

export const MARKETING = [
  { id: 'data.birthdays', title: tr('Birthdays'), route: PEOPLE, allowed: canCount, ahead: true, fetch: fetchBirthdays, reply: replyBirthdays },
  { id: 'data.ages', title: tr('Ages of members'), route: PEOPLE, allowed: canCount, fetch: fetchAges, reply: replyAges, next: ['data.sources'] },
  {
    id: 'data.sources',
    title: tr('How new people find us'),
    route: PEOPLE,
    allowed: canCount,
    fetch: (api, { period }) => CUSTOM.fetch(api, { spec: SOURCES, period }),
    reply: (data, query, f) => CUSTOM.reply(data, { ...query, spec: SOURCES }, f),
    next: ['data.converted'],
  },
  // GET /app-notifications needs the app itself too, the page's guard does not.
  { id: 'data.app-notifications', title: tr('App notification results'), route: '/app-notifications', allowed: (ctx) => ctx.hasFeature('mobile_app') && canOpen('/app-notifications')(ctx), fetch: fetchPushes, reply: replyPushes },
  { id: 'data.coupons', title: tr('Coupons and ads'), route: null, allowed: ({ user }) => Boolean(user), fetch: async () => ({}), reply: replyCoupons, next: ['data.discounts', 'data.sources', 'data.app-notifications'] },
];
