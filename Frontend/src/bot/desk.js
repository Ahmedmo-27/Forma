/**
 * Front desk questions: who stopped coming, and what the packages cost and include.
 * Both are read by their own words, because a package can be called anything.
 */
import { canSeeRoute } from '../lib/canSeeRoute.js';
import { durationToMonths, packageDurationLabel } from '../lib/packageDuration.js';
import { tr } from '../i18n/translate.js';
import { QUIET } from './answers.js';
import { count, TABLES } from './custom.js';
import { fold } from './match.js';
import { daysIn, parsePeriod, parseSpan } from './period.js';

const any = (words) => new RegExp(`(?:^| )(?:${words.trim().replace(/\s*\n\s*/g, '|')})(?= |$)`);
const set = (words) => new Set(fold(words).split(' '));
const SHOWN = 10;

// ── Members who have not come ────────────────────────────────────────────────

const AWAY = any(`
  (?:not|never|no|didn t|didnt|hasn t|hasnt|haven t|havent|don t|doesn t) (?:been )?(?:\\S+ )?(?:visit|visits|visited|come|came|coming|attend|attended|attending|show|showed|shown|check|checked|checking|in|here|to the gym)
  absent|no shows? at the gym
  مجاش|مجتش|مجوش|ماجاش|ماجوش|ما جاش|ما جوش|مبيجوش|مبيجيش|مش بييجوا|مش بيجوا|مش بييجي|محضرش|محضروش|مزاروش|غايب|غايبين|الغايبين
  magash|magosh|ma gash|ma gosh|mabygosh|mabyegosh|ma7adrsh|ma7adrosh|8ayeb|8aybeen
`);
/** Any other word ("yoga", "paid", a name) makes it another question. */
const AWAY_WORDS = set(`who which what how many much members member active people clients customers list show me give tell the a an is are was were of our has have had did do does hasn t haven didn don not never no been visit visits visited come came coming attend attended attending showed shown up check checked checking in here to gym at for since from over more than least least or last past days weeks months day week month absent yet
  مين الاعضاء اعضاء عضو كام عدد الناس اللي لسه بقالهم بقاله من في الجيم للجيم اكتر ولا هات وريني ما جاش جوش مجاش مجتش مجوش ماجاش ماجوش مبيجوش مبيجيش مش بييجوا بيجوا بييجي محضرش محضروش مزاروش غايب غايبين الغايبين
  meen el a3da2 a3da2 kam 3adad elly elli lesa ba2alhom ba2alo men fi gym magash magosh ma gash gosh mabygosh mabyegosh ma7adrsh ma7adrosh 8ayeb 8aybeen`);
export const AWAY_DAYS = 30;

/** { period, unread } when members who stopped coming are asked about, or null. "30 days" and "a month" need no "last". */
export function awayIn(text) {
  if (!AWAY.test(fold(text))) return null;
  const { period, rest, unread } = parsePeriod(text);
  const span = period || unread ? { days: null, rest } : parseSpan(text);
  if (!span.rest.split(' ').filter(Boolean).every((word) => AWAY_WORDS.has(word) || (unread && /\d/.test(word)))) return null;
  return { period: period || { unit: 'days', offset: 0, n: Math.min(span.days || AWAY_DAYS, 366) }, unread: Boolean(unread) };
}

const PEOPLE = TABLES.members.routes;
// "In the last 30 days" starts 29 days ago, and whoever last came before that has been away for 30.
const awayFor = ({ from }, today) => daysIn(from, today);

const fetchAway = (api, { period }, { today }) => count(api, {
  table: 'members', measure: 'list', field: 'away', order: 'most',
  where: [{ field: 'status', value: 'active' }, { field: 'away', is: 'over', value: awayFor(period, today) - 1 }],
});

function replyAway({ value, list, own }, { period }, f) {
  const { t, num } = f;
  const days = awayFor(period, f.today);
  const vars = { count: num(value), days: num(days) };
  return {
    text: value ? t(tr('Active members who have not come for {days} days or more: {count}.'), vars) : t(tr('Every active member has come in the last {days} days, or joined since.'), vars),
    rows: list.map(({ label, value: away }) => ({ label, value: t(tr('{n} days'), { n: num(away) }) })),
    notes: [
      value > list.length && t(tr('Showing {n} of {total}.'), { n: num(list.length), total: num(value) }),
      value > 0 && t(tr('Someone who never came is counted from the day they were added.')),
      f.branch && t(tr('A visit to any branch counts.')),
      own && t(tr('This counts your own members only.')),
    ],
    chips: [days < 60 ? t(tr('Who has not come in 60 days?')) : t(tr('Who has not come in 30 days?'))],
  };
}

// ── Packages ─────────────────────────────────────────────────────────────────

const PACK = any('packages?|memberships?|subscriptions?|باقه|الباقه|باقات|الباقات|باكدج|الباكدج|باكدجات|اشتراك|الاشتراك|اشتراكات|الاشتراكات|package|packages|ba2a|el ba2a|ba2et|ba2at|eshterak|eshterakat');
const PRICE = any(`
  prices?|pricing|costs?|how much (?:is|are|does|for)|includes?|included|including|offers?|what s in|come with|comes with|cheapest|most expensive
  سعر|السعر|سعرها|سعره|اسعار|الاسعار|بكام|تمن|تمنها|فيها ايه|فيه ايه|تشمل|بتشمل|يشمل|بيشمل|مميزات|ارخص|اغلي
  se3r|as3ar|bekam|bkam|feeha eh|feha eh|fiha eh|feeh eh|ar5as|a8la
`);
const WHICH = any('(?:what|which) (?:\\S+ )?(?:packages|memberships|subscriptions) (?:do we|do you|are|we)|(?:list|show) (?:\\S+ )?(?:packages|memberships)|available packages|(?:ايه|وريني) الباقات|الباقات (?:ايه|المتاحه|اللي عندنا)|عندنا باقات ايه|eh el (?:packages|ba2at)|3andena (?:packages|ba2at) eh');
/** Sales, one person's package, or something to do. */
const NOT_PRICES = any(`
  sold|sell|sells|selling|sales?|made|make|revenue|income|discounts?|refunds?|by|per|each|every|compare|average|paid|pay|owes?|left|remaining|members?|people|clients?|guests?|who|whose|when|my|his|her|their|renew|renewals?|upgrade|request|approve|how (?:do|can|to|should)|edit|create|change|add|delete|update|set|expir\\S*|ends?|pt|private|coach|drop|shop|why|if|should|best|popular
  باع|بعنا|مبيعات|المبيعات|خصم|استرجاع|لكل|حسب|دفع|عليه|عضو|اعضاء|الاعضاء|مين|امتي|ازاي|جديده|جديد|عدل|تعديل|غير|اعمل|اضيف|ضيف|امسح|بيخلص|خلص|برايفت|كوتش|المحل|ليه|احسن|اكتر|دخل|دخلت
  ba3|be3na|ba3na|mabe3at|5asm|meen|emta|ezay|3adel|a3mel|private|coach|a7san|aktar
`);
const AROUND = set(`what whats s is are the a an of for our we do you does have has how much many package packages membership memberships subscription subscriptions price prices pricing cost costs include includes included including offer offers in it come comes with cheapest most expensive now currently available list show me tell give about and all
  باقه الباقه باقات الباقات باكدج الباكدج باكدجات اشتراك الاشتراك اشتراكات الاشتراكات سعر السعر سعرها سعره اسعار الاسعار بكام تمن تمنها فيها فيه ايه تشمل بتشمل يشمل بيشمل مميزات ارخص اغلي عندنا المتاحه اللي وريني هات كام قد في من
  ba2a el ba2et ba2at eshterak eshterakat se3r as3ar bekam bkam feeha feha fiha feeh eh ar5as a8la 3andena kam`);
const LENGTHS = { monthly: 1, شهري: 1, shahry: 1, quarterly: 3, yearly: 12, annual: 12, سنوي: 12, السنوي: 12, sanawy: 12 };

/** { name } when the price or contents of a package are asked about, or null. name is '' for all of them. */
export function packageIn(text) {
  const message = fold(text);
  if (!PACK.test(message) || !(PRICE.test(message) || WHICH.test(message)) || NOT_PRICES.test(message)) return null;
  if (/\p{L}['’]s /u.test(text.replace(/^\s*what['’]s /i, ''))) return null; // "Ahmed's package"
  const { period, unread } = parsePeriod(text);
  if (period || unread) return null;
  const name = message.split(' ').filter((word) => !AROUND.has(word));
  return name.length <= 5 ? { name: name.join(' ') } : null;
}

const includesAll = (text, words) => words.every((word) => fold(text).split(' ').some((part) => part.startsWith(word)));

/** By name first, then by length: "3 months" fits a package called Silver that lasts 3 months. */
function packagesCalled(packages, name) {
  const words = name.split(' ');
  const exact = packages.filter((pack) => fold(pack.name) === name);
  if (exact.length) return exact;
  const called = packages.filter((pack) => includesAll(pack.name, words) || includesAll(pack.name, words.map((word) => word.replace(/^ال(?=.{2})/, ''))));
  if (called.length) return called;
  const months = LENGTHS[name] || Number(name.match(/^(\d{1,2}) (?:months?|شهر|شهور|shahr|shohoor)$/)?.[1]);
  return months ? packages.filter((pack) => durationToMonths(pack.duration) === months) : [];
}

async function fetchPackages(api, { name }) {
  const { data } = await api.getPackages({ limit: 1000 }, QUIET);
  const packages = [...data.packages].sort((a, b) => a.price - b.price);
  const found = name ? packagesCalled(packages, name) : packages;
  return { packages: found.length ? found : packages, missing: Boolean(name) && !found.length };
}

const namesOf = (list) => (list || []).map((item) => item?.name).filter(Boolean);

function packageRows(pack, f) {
  const { t, num } = f;
  const yes = (label, value, detail = '') => ({ label: t(label), value, detail });
  const opened = [...namesOf(pack.opensSessionIds), ...namesOf(pack.opensCategoryIds)];
  const branches = pack.locationScope === 'branches' ? namesOf(pack.eligibleLocationIds) : [];
  return [
    yes(tr('Price'), f.money(pack.price)),
    yes(tr('Lasts'), packageDurationLabel(t, pack.duration)),
    pack.accessType === 'sessions' && yes(tr('Visits'), num(pack.sessionLimit)),
    yes(tr('Open gym'), pack.includesOpenGym === false && !pack.opensAllSessions ? t(tr('Not included')) : t(tr('Included'))),
    pack.opensAllSessions && yes(tr('Classes'), t(tr('All of them'))),
    !pack.opensAllSessions && opened.length > 0 && yes(tr('Classes'), pack.sessionCredits ? num(pack.sessionCredits) : t(tr('No limit')), opened.join(t(', '))),
    pack.free_pt_sessions > 0 && yes(tr('Free PT sessions'), num(pack.free_pt_sessions)),
    pack.freezeLimitDays > 0 && yes(tr('Freeze days'), num(pack.freezeLimitDays)),
    pack.invitationLimit > 0 && yes(tr('Invitations'), num(pack.invitationLimit)),
    pack.isShared && yes(tr('People who share it'), num(pack.sharedMemberCount)),
    pack.renewalDiscountPercent > 0 && yes(tr('Discount when renewing'), f.percent(pack.renewalDiscountPercent / 100)),
    branches.length > 0 && yes(tr('Branches'), branches.join(t(', '))),
  ].filter(Boolean);
}

function replyPackages({ packages, missing }, { name }, f) {
  const { t, num, money } = f;
  if (!packages.length) return { text: t(tr('There are no packages on sale yet.')) };
  if (packages.length === 1 && !missing) return { text: `${packages[0].name}: ${money(packages[0].price)}`, rows: packageRows(packages[0], f) };
  const [low, high] = [packages[0].price, packages.at(-1).price];
  const vars = { count: num(packages.length), low: money(low), high: money(high), name };
  const prices = low === high ? t(tr('Packages: {count}, at {low}.'), vars) : t(tr('Packages: {count}, from {low} to {high}.'), vars);
  return {
    text: missing ? `${t(tr('I found no package called “{name}”. These are the ones on sale.'), vars)} ${prices}` : prices,
    rows: packages.slice(0, SHOWN).map((pack) => ({ label: pack.name, value: money(pack.price), detail: packageDurationLabel(t, pack.duration) })),
    notes: [packages.length > SHOWN && t(tr('Showing {n} of {total}.'), { n: num(SHOWN), total: num(packages.length) })],
    chips: packages.slice(0, 3).map((pack) => t(tr('What does the {name} package include?'), { name: pack.name })),
  };
}

// GET /packages. The API still has the last word.
const PACKAGE_READERS = ['Owner', 'General Manager', 'Sales Manager', 'Sales', 'Receptionist', 'Accountant', 'Head Coach', 'Coach'];

export const DESK = [
  {
    id: 'data.away',
    title: tr('Members who have not come'),
    route: PEOPLE,
    allowed: ({ user, hasFeature }) => ['members', 'checkin'].every(hasFeature) && PEOPLE.some((route) => canSeeRoute(user, hasFeature, route)),
    defaultPeriod: { unit: 'days', offset: 0, n: AWAY_DAYS },
    fetch: fetchAway,
    reply: replyAway,
    next: ['data.at-risk'],
  },
  {
    id: 'data.packages',
    title: tr('Package prices'),
    route: '/sales/packages',
    allowed: ({ user, hasFeature }) => hasFeature('packages') && PACKAGE_READERS.includes(user?.role),
    fetch: fetchPackages,
    reply: replyPackages,
  },
  // Not "Forma does not record it": attendance is its own module, which the bot cannot read yet.
  { id: 'data.staff-attendance', title: tr('Staff attendance'), route: null, allowed: ({ user }) => Boolean(user), fetch: async () => ({}), reply: (_data, _query, { t }) => ({ text: t(tr('I can’t answer questions about staff attendance yet, such as who was late or who is on shift.')) }) },
];
