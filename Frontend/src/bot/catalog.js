import AR from '../i18n/ar.js';
import { canSeeRoute } from '../lib/canSeeRoute.js';
import { tutorialSections, visibleSteps } from '../tutorials/tutorial-data.js';
import { ANSWERS } from './answers.js';
import { CUSTOM, routesFor, specPeriod } from './custom.js';
import { asksForCosts, followUp, partsAsked } from './followUp.js';
import { COACHING, TRAINING } from './coaching.js';
import { awayIn, DESK, packageIn } from './desk.js';
import { HISTORY } from './history.js';
import { buildIndex, fold, leftover, rank, resolve, tokens } from './match.js';
import { PERSON, personIn } from './person.js';
import { addDays, daysIn, parseAhead, parsePeriod, withDates } from './period.js';
import { DUE, MONEY_ANSWERS } from './money.js';
import { MARKETING } from './marketing.js';
import { OPERATIONS, WAITING } from './operations.js';
import { OWN } from './own.js';
import { PHRASES } from './phrases.js';
import { TEAM, TEAM_ID, teamIn } from './team.js';
import { tr } from '../i18n/translate.js';

/** Pages no guide opens yet: the bot can only link to them. */
const PAGES = [
  { id: 'page.expiring', title: 'Expiring Soon', route: '/sales/expiring' },
  { id: 'page.expired', title: 'Expired members', route: '/reports/expired' },
  { id: 'page.app-inbox', title: 'App inbox', route: '/app-inbox' },
  { id: 'page.app-notifications', title: 'App notifications', route: '/app-notifications' },
  { id: 'page.task-requests', title: 'Task assignment requests', route: '/tasks/requests' },
  { id: 'page.coach-classes', title: 'My Sessions', route: '/coach/classes' },
  { id: 'page.pt-clients', title: 'PT Clients', route: '/coach/clients' },
  { id: 'page.pt-report', title: 'PT Report', route: '/reports/pt' },
  { id: 'page.foods', title: 'Foods', route: '/coach/foods' },
  { id: 'page.exercises', title: 'Exercises', route: '/coach/exercises' },
  { id: 'page.adherence', title: 'Adherence', route: '/coach/adherence' },
  { id: 'page.pt-app', title: 'PT in the App', route: '/coach/pt-app' },
];

export const ENTRIES = [
  ...tutorialSections.flatMap((section) => section.scenarios).map((scenario) => ({
    id: scenario.id,
    title: scenario.title,
    subtitle: scenario.subtitle,
    keywords: scenario.keywords,
    scenario,
  })),
  ...PAGES,
  ...[...ANSWERS, ...MONEY_ANSWERS, ...OPERATIONS, ...COACHING, ...MARKETING, ...TEAM, ...DESK, ...OWN].map((answer) => ({ id: answer.id, title: answer.title, answer })),
];

// CUSTOM answers what the AI model turned into a spec, PERSON a name or number in the message. Neither is matched or offered by itself.
const BY_ID = new Map([...ENTRIES, ...[CUSTOM, PERSON].map((answer) => ({ id: answer.id, title: answer.title, answer }))].map((entry) => [entry.id, entry]));

/** Suggested questions, in the words the person would send. */
export const QUESTIONS = {
  'add-member': 'How do I add a member?',
  'add-guest': 'How do I add a new guest?',
  'data.summary': 'How is the gym doing?',
  'data.revenue': 'How much did the gym make last week?',
  'data.payments': 'How did people pay this month?',
  'data.unpaid': 'Who still owes us money?',
  'data.new-members': 'How many people joined this month?',
  'data.check-ins': 'How many check-ins this week?',
  'data.expiring': 'How many memberships are expiring soon?',
  'data.my-sales': 'How much did I sell this month?',
  'data.my-clients': 'How many clients do I have?',
  'data.my-sessions': 'What classes do I have today?',
  'data.my-tasks': 'What are my tasks today?',
  'data.shop-sales': 'What did the shop sell today?',
  'data.shop-stock': 'Which products are running low?',
  'data.approvals': 'What is waiting for my approval?',
  'data.crowd': 'Is the gym busy now?',
  'data.app-orders': 'Are there new orders from the app?',
  'data.maintenance': 'Which maintenance checks are due?',
  'package-requests': 'Which package requests are waiting for approval?',
  'create-staff': 'How do I add a staff member?',
  'access-control': 'How do I change what staff can see?',
  'session-schedule': 'Where is the class schedule?',
  'page.expiring': 'Whose membership is ending soon?',
  'sales-requests': 'Where are the assignment requests?',
  'manager-call-center': 'What did my team write after their calls?',
  'packages': 'How do I create a package?',
  'my-call-center': 'Who should I call?',
  'request-package': 'How do I request a package for a member?',
  'member-freeze': 'How do I freeze a membership?',
  'member-packages': 'How do I see a member’s package?',
  'check-in': 'How do I check in a member?',
  'drop-ins': 'How do I record a drop-in?',
  'coach-checkin': 'How do I check in a session?',
  'assign-tasks': 'How do I assign a task?',
  'create-coach': 'How do I add a coach?',
  'coach-targets': 'Where are the coach targets?',
  'page.exercises': 'Where is the exercise library?',
  'accounting-dashboard': 'Where is the accounting overview?',
  'contracts': 'How do I find a contract?',
  'refund-package': 'How do I refund a member?',
  'payment-plans': 'How do I collect an installment?',
  'retail-pos': 'How do I sell a product?',
  'retail-sales': 'Where is the shop sales history?',
  'contacts': 'Where are the staff phone numbers?',
};

/** Offered after an answer, next to the questions above. */
const NEXT_QUESTIONS = {
  'data.classes': 'What classes are on today?',
  'data.waitlist': 'Who is on a waitlist?',
  'data.revenue': 'How much did the gym make this month?',
  'data.vendor-dues': 'How much do we owe the vendors?',
  'data.best-check-in-day': 'Which day was the busiest?',
  'data.best-sales-day': 'What was our best day for sales?',
  'data.pt-sold': 'How many PT sessions were sold?',
  'data.pt-used': 'How many PT sessions were used?',
  'data.pt-expiring': 'Which PT sessions are about to expire?',
  'data.churn': 'How many members left?',
  'data.at-risk': 'Who might leave?',
  'data.converted': 'How many guests became members?',
  'data.next-steps': 'What should I do next?',
  'data.goals': 'Which goals should we set?',
  'data.adherence': 'Which clients need attention?',
  'data.no-plan': 'Which clients have no plan?',
  'data.birthdays': 'Who has a birthday this week?',
  'data.ages': 'How old are our members?',
  'data.sources': 'How do new people find us?',
  'data.app-notifications': 'How did the last app notification do?',
  'data.coach-team': 'How are the coaches doing?',
  'data.sales-team': 'How is the sales team doing?',
  'data.away': 'Who has not come in 30 days?',
  'data.packages': 'How much are the packages?',
};

const DOCS = ENTRIES.map((entry) => {
  const { en = [], ar = [], franco = [] } = PHRASES[entry.id] || {};
  const questions = [QUESTIONS[entry.id], NEXT_QUESTIONS[entry.id]].filter(Boolean)
    .flatMap((text) => [text, AR[text] || ''])
    // Data questions are matched without their dates.
    .map((text) => (entry.answer ? parsePeriod(text).rest : text));
  return {
    id: entry.id,
    phrases: [entry.title, AR[entry.title] || '', ...questions, ...en, ...ar, ...franco],
    keywords: entry.keywords,
  };
});
const INDEX = buildIndex(DOCS);
const DATA = buildIndex(DOCS.filter(({ id }) => BY_ID.get(id).answer));
const GUIDES = buildIndex(DOCS.filter(({ id }) => !BY_ID.get(id).answer));

/** Which questions each role is offered, most useful first. */
export const CHIPS = {
  Owner: ['data.summary', 'data.revenue', 'data.approvals', 'data.crowd', 'add-member', 'create-staff', 'access-control'],
  'General Manager': ['data.summary', 'data.revenue', 'data.approvals', 'data.crowd', 'add-member', 'create-staff', 'session-schedule'],
  'Sales Manager': ['data.new-members', 'data.check-ins', 'add-member', 'page.expiring', 'sales-requests', 'manager-call-center', 'packages'],
  Sales: ['data.my-sales', 'add-guest', 'page.expiring', 'my-call-center', 'data.my-tasks', 'request-package', 'data.expiring', 'member-freeze'],
  Receptionist: ['check-in', 'data.crowd', 'data.app-orders', 'add-member', 'data.expiring', 'data.maintenance', 'member-freeze', 'drop-ins', 'member-packages'],
  'Head Coach': ['data.my-sessions', 'data.my-clients', 'coach-checkin', 'data.expiring', 'assign-tasks', 'create-coach', 'coach-targets'],
  Coach: ['data.my-sessions', 'data.my-clients', 'data.my-tasks', 'coach-checkin', 'data.expiring', 'page.exercises'],
  Accountant: ['data.revenue', 'data.payments', 'data.unpaid', 'accounting-dashboard', 'contracts', 'refund-package', 'payment-plans', 'package-requests'],
  Retail: ['data.shop-sales', 'data.shop-stock', 'retail-pos', 'retail-sales', 'contacts'],
};

const MEMBER_LISTS = ['/members', '/sales/members', '/coach/members'];
const STAFF_LISTS = { sales: '/sales/team', receptionist: '/sales/team', coach: '/coach/team', staff: '/owner/teams' };

/**
 * What this person can do with an entry, or null when it is not for them.
 * ctx: { user, hasFeature, hasSessions }
 * `route` is null when there is no page to open (a menu in the top bar, for example).
 * `data` is true when the bot answers with numbers.
 */
export function describe(id, ctx) {
  const { user, hasFeature, hasSessions } = ctx;
  const entry = BY_ID.get(id);
  if (!entry) return null;
  const { title, subtitle } = entry;
  const can = (path) => canSeeRoute(user, hasFeature, path);
  if (entry.answer) {
    const { allowed, route } = entry.answer;
    return allowed(ctx) ? { id, title, route: [route].flat().find(can) || null, guide: false, data: true } : null;
  }
  if (!entry.scenario) return can(entry.route) ? { id, title, subtitle, route: entry.route, guide: false } : null;

  const first = visibleSteps(entry.scenario, user, hasFeature, hasSessions).find((step) => !step.findStep);
  if (!first) return null;
  // A member or staff profile needs a person first, so its page is the list to pick them from.
  if (first.memberTab) {
    if (!can('/members/any')) return null;
    return { id, title, subtitle, route: MEMBER_LISTS.find(can) || null, guide: true };
  }
  if (first.subject) {
    const list = STAFF_LISTS[first.subject];
    return { id, title, subtitle, route: can(list) ? list : null, guide: true };
  }
  if (first.route && !can(first.route)) return null;
  return { id, title, subtitle, route: first.route || null, guide: true };
}

const SMALL_TALK = Object.entries({
  hello: ['hi', 'hello', 'hey', 'hi there', 'hello there', 'how are you', 'how are you doing', 'good morning', 'good evening', 'اهلا', 'اهلا وسهلا', 'هاي', 'مرحبا', 'السلام عليكم', 'سلام عليكم', 'صباح الخير', 'مساء الخير', 'ازيك', 'ahlan', 'salam', 'salam 3alekom', 'ezayak', 'ezayek', 'saba7 el 5eer', 'masa2 el 5eer'],
  thanks: ['thanks', 'thank you', 'thank you so much', 'thx', 'شكرا', 'شكرا جدا', 'متشكر', 'تسلم', 'shokran', 'teslam', 'merci', 'ميرسي'],
  help: ['help', 'help me', 'what can you do', 'who are you', 'what is your name', 'are you a robot', 'are you human', 'are you ai', 'مساعده', 'ساعدني', 'بتعمل ايه', 'انت مين', 'sa3edny', 'bte3mel eh', 'enta meen'],
  bye: ['bye', 'bye bye', 'goodbye', 'good night', 'see you', 'مع السلامه', 'باي', 'تصبح علي خير', 'سلام', 'bye bye', 'ma3 el salama', 'tesba7 3ala 5eer'],
  now: ['what time is it', 'what is the time', 'what is the date', 'what is the date today', 'what day is it', 'what day is today', 'الساعه كام', 'الساعه كام دلوقتي', 'النهارده كام', 'النهارده ايه', 'النهارده يوم ايه', 'el sa3a kam', 'elsa3a kam', 'el naharda kam', 'el naharda eh'],
  yes: ['yes', 'yeah', 'yep', 'ok', 'sure', 'ايوه', 'ايوا', 'اه', 'نعم', 'تمام', 'aywa', 'ah', 'tamam'],
  no: ['no', 'nope', 'not that', 'لا', 'لا مش دي', 'la', 'la2', 'la2a'],
}).flatMap(([type, phrases]) => phrases.map((text) => [fold(text), type]));
const SMALL_TALK_TYPE = new Map(SMALL_TALK);

/** Where a Sales rep finds their own figures when the gym's money is not for them. */
const OWN_NUMBERS = 'sales-dashboard';
const MONEY = ['data.revenue', 'data.counted', 'data.membership-sales', 'data.best-sales-day', 'data.summary', 'data.payments'];

/** What else answers a question, for people the first entry is not for: a manager's "how much did I sell" is the sales page. */
const INSTEAD = {
  'data.my-sales': [OWN_NUMBERS],
  'data.my-clients': ['page.pt-clients'],
  'data.my-sessions': ['data.classes'],
  'data.classes': ['data.my-sessions'],
  'retail-products': ['data.shop-stock'],
  'data.unpaid': ['contracts'], // a rep's contracts page shows what their own members still owe
};
/** "Sales today" or "how much did I make" from someone who may not see the gym's money means their own. */
const MINE = /(?:^| )(?:i|my|me|انا|ana)(?= |$)|^(?:(?:how (?:much|many)|total|كام|kam) )?(?:sales|المبيعات|مبيعات|(?:el )?mabe3at)$/;
const OWN_MONEY = { Sales: 'data.my-sales', Retail: 'data.shop-sales' };
const FOR_CASHIERS = { [OWN_NUMBERS]: 'data.shop-sales', 'data.my-sales': 'data.shop-sales' };
const insteadOf = (id, ctx, text) => [...(INSTEAD[id] || []), ctx.user?.role === 'Retail' && FOR_CASHIERS[id], id === 'data.revenue' && MINE.test(text) && OWN_MONEY[ctx.user?.role]].find((other) => other && describe(other, ctx));

/** "Not for your account", with their own sales page for a Sales rep who asked about money. */
export function denied(id, ctx) {
  const own = ctx.user?.role === 'Sales' && MONEY.includes(id) && describe(OWN_NUMBERS, ctx);
  return { type: 'denied', title: BY_ID.get(id).title, entries: own ? [own] : [] };
}

/** Replies that do not change what is being talked about. */
const ASIDES = ['hello', 'thanks', 'help', 'bye', 'now', 'yes', 'no', 'untracked', 'failed', 'unread', 'dates', 'chat'];

const MAX_DAYS = 367; // the longest range the reports take, counting both ends
const ENDED = { table: 'members', measure: 'list', field: 'ends', dates: 'ends', order: 'most', where: [{ field: 'status', is: 'is', value: 'expired' }] };
const ENDINGS = ['page.expired', 'page.expiring', 'data.expiring'];
const ENDING = { ...ENDED, order: 'least', where: [] };

/** The data answer a short follow-up belongs to, or null once the talk moved on. */
function beingDiscussed(messages) {
  const last = messages.findLast((message) => !message.mine && !ASIDES.includes(message.type) && message.id !== 'data.counted');
  return last?.type === 'data' && last.id !== PERSON.id ? last : null;
}

/** { person, found } when the last answer was about one person. */
function lastPerson(messages) {
  const last = messages.findLast((message) => !message.mine && !ASIDES.includes(message.type));
  return last?.id === PERSON.id && last.type === 'data' ? { person: last.query.person, found: Boolean(last.data?.person) } : null;
}

const isWord = (word) => tokens(word).some((token) => INDEX.counts.has(token));

/** False for dates that are all in the future, or more than the reports take. */
const countable = ({ from, to }) => from <= to && daysIn(from, to) <= MAX_DAYS;

/**
 * A reply for one entry. Data entries come back as { type: 'data', id, query } for the caller to fetch.
 * asked: what the message said besides the question: { period, ahead, parts, keepParts, unread, ended, spec }.
 */
export function answerWith(id, ctx, messages = [], asked = {}) {
  const entry = describe(id, ctx);
  if (!entry) return denied(id, ctx);
  if (!entry.data) return { type: 'answer', entries: [entry] };
  // The ready answer only looks ahead from today, so past and exact dates are counted from the member list.
  if (id === 'data.expiring' && !asked.unread && (asked.ended || asked.period?.unit === 'dates' || asked.period?.month)) {
    return answerWith(CUSTOM.id, ctx, messages, { ...asked, spec: asked.ended ? ENDED : ENDING });
  }
  // "Due this week" is about the due dates. Without dates, or for today, it is everything unpaid now.
  if (id === 'data.unpaid' && (asked.ahead || (asked.period && !(asked.period.unit === 'day' && !asked.period.offset)))) {
    const dates = asked.ahead ? { from: ctx.today, to: addDays(ctx.today, asked.ahead) } : {};
    return answerWith(CUSTOM.id, ctx, messages, { ...asked, spec: { ...DUE, ...dates } });
  }
  // "Was the gym busy yesterday": the crowd is only known for now, the check-ins are known for every day.
  if (id === 'data.crowd' && asked.period && withDates(asked.period, ctx.today)?.to < ctx.today && describe('data.check-ins', ctx)) return answerWith('data.check-ins', ctx, messages, asked);
  if (id === 'data.waitlist' && (asked.period || asked.ahead)) {
    const dates = asked.ahead ? { from: ctx.today, to: addDays(ctx.today, asked.ahead) } : {};
    return answerWith(CUSTOM.id, ctx, messages, { ...asked, spec: { ...WAITING, ...dates } });
  }
  if (id === PERSON.id && asked.person.training && !TRAINING.allowed(ctx)) return { type: 'denied', title: TRAINING.title, entries: [] };
  if (id === PERSON.id) {
    const { show, period: typed, unread } = asked.person;
    if (!show) return { type: 'data', id, entries: [entry], query: { person: asked.person } };
    if (!ctx.hasFeature(HISTORY[show].feature)) return { type: 'denied', title: HISTORY[show].title, entries: [] };
    if (unread) return { type: 'unread' };
    const dates = typed || (show === 'visits' ? { unit: 'month', offset: 0 } : null);
    const period = dates && withDates(dates, ctx.today);
    if (dates && (!period || !countable(period))) return { type: 'dates' };
    return { type: 'data', id, entries: [entry], query: { person: asked.person, ...(period && { period, implied: !typed }) } };
  }
  if (id === CUSTOM.id) {
    const { spec } = asked;
    if (asked.unread && !spec.from) return { type: 'unread' };
    const route = routesFor(spec).find((path) => canSeeRoute(ctx.user, ctx.hasFeature, path)) || null;
    const { invalid, ...dates } = specPeriod(spec, asked.period, ctx.today);
    if (invalid || (dates.period && !countable(dates.period))) return { type: 'dates' };
    return { type: 'data', id, entries: [{ ...entry, route }], query: { spec, ...dates } };
  }
  // Other dates than the ones asked for would look like an answer.
  if (asked.unread) return { type: 'unread' };
  const { defaultPeriod, ahead = false } = BY_ID.get(id).answer;
  const period = withDates({ ...(asked.period || defaultPeriod || { unit: 'month', offset: 0 }), ahead }, ctx.today);
  if (ahead && period) period.to = period.end;
  if (!period || !countable(period)) return { type: 'dates' };
  return {
    type: 'data',
    id,
    entries: [entry],
    query: {
      ...(asked.name && { name: asked.name }),
      ...(asked.pace && { pace: true }),
      ...(asked.lacks && { lacks: true }),
      period,
      implied: !asked.period && !defaultPeriod,
      ahead: asked.ahead ?? null,
      // "Without the shop" as a follow-up stays for the whole chat. Parts named inside a full question do not.
      parts: asked.parts || (id === 'data.revenue' ? messages.findLast((message) => message.query?.keepParts)?.query.parts : null) || null,
      keepParts: Boolean(asked.keepParts),
    },
  };
}

/** Words that ask for a number or a name, not for how to do something. */
const ASKS = /(?:^| )(?:how (?:much|many)|who|which|what|total|number|average|best|كام|مين|عدد|ايه|kam|meen|3adad|eh)(?= |$)/;

/** Words that ask to split, rank or explain numbers, which the ready answers do not do. */
const SPLITS = /(?:^| )(?:by|per|each|every|compare|compared|versus|vs|why|explain|breakdown|split|most|least|top|highest|lowest|biggest|smallest|busiest|average|rank(?:ing)?|حسب|لكل|كل واحد|قارن|مقارنه|ليه|اشرح|اكتر|اكثر|اقل|اعلي|متوسط|اكبر|انهي|اشهر|aktar|aktr|a2al|akbar|leh|leih|anhy|motawaset|2aren|likol|lekol)(?= |$)/;
const HOW_TO = /(?:^| )(?:how (?:do|can|to|should)|ازاي|ezay|ezzay|ezai)(?= |$)/;

const COUNTS = /(?:^| )(?:how (?:much|many)|كام|عدد|kam|3adad)(?= |$)/;

const REVENUE = /(?:^| )(?:revenue|income|did (?:the gym|we) (?:make|earn)|ايراد|erad)(?= |$)/;

/** "Refund" fits a guide and a number equally well. Unless a number was asked for, the guide is meant. */
function find(text, isAllowed) {
  const result = resolve(INDEX, text, isAllowed);
  if (result.type !== 'choices' || ASKS.test(fold(text))) return result;
  const guide = resolve(GUIDES, text, isAllowed);
  return guide.type === 'answer' || guide.ids?.length === 1 ? guide : result;
}

/** "My tasks" and "shop sales" are also what guides are called. In exactly these words, the numbers are meant. */
const OWN_WORDS = new Map(DOCS.filter(({ id }) => OWN.some((answer) => answer.id === id)).flatMap(({ id, phrases }) => phrases.map((text) => [parsePeriod(text).rest, id])));

/** Answers matched without their "next 30 days". */
const LOOKS_AHEAD = ['data.unpaid', 'data.birthdays'];

/** Something to write or think up, which is the AI's work: "birthday message", "campaign ideas". */
const WRITING = /(?:^| )(?:ideas?|message|text|wish|wishes|happy|caption|write|suggest|افكار|فكره|رساله|اكتب|اكتبلي|اقترح|كلام|afkar|fekra|resala|ekteb|ektebly|eqtere7)(?= |$)/;

/** The matcher drops "not", and "inactive members" are not PT clients. */
const IDLE = /\binactive (?:pt )?clients?\b|\bclients?\b.* inactive\b|\b(?:not|never|hasnt|havent|isnt|arent|(?:hasn|haven|isn|aren|didn) t)(?: been)? train(?:ed|ing)?\b/;

/** The entry a message asks for. Data questions are matched without their dates, everything else as typed. */
function understand(text, { period, rest, ahead }, isAllowed) {
  const own = !HOW_TO.test(fold(text)) && OWN_WORDS.get(rest);
  if (own) return { type: isAllowed(own) ? 'answer' : 'denied', id: own };
  if (IDLE.test(fold(text))) return { type: isAllowed('data.adherence') ? 'answer' : 'denied', id: 'data.adherence' };
  // "Shop revenue last week" is the gym's share of it, as the revenue answer counts it, not what the shop sold.
  if (period && REVENUE.test(rest) && partsAsked(rest) && isAllowed('data.revenue')) return { type: 'answer', id: 'data.revenue' };
  // "Installments due next week": the expiring list looks ahead too, and would win on those words.
  if (ahead.days) {
    const due = find(ahead.rest, isAllowed);
    if (LOOKS_AHEAD.includes(due.id)) return due;
  }
  const isData = ({ type, id }) => (type === 'answer' || type === 'denied') && Boolean(BY_ID.get(id).answer);
  // "Refunds last month" wants the number: nobody puts dates on a how-to question.
  if (period || COUNTS.test(rest) || /\bhow did\b/.test(rest)) {
    const [number] = rank(DATA, rest).filter((row) => isAllowed(row.id));
    const [page] = rank(GUIDES, rest);
    if (number?.score >= 0.6 && number.score >= (page?.score || 0)) return { type: 'answer', id: number.id };
  }
  const whole = find(text, isAllowed);
  const undated = rest === fold(text) ? whole : find(rest, isAllowed);
  // "Weather today" shares only "today" with "my tasks today".
  if (undated !== whole && undated.type === 'none' && tokens(rest).length) return undated;
  if (isData(undated)) return undated;
  const expiring = [whole, undated, ahead.days ? find(ahead.rest, isAllowed) : whole]
    .some(({ type, id }) => id === 'data.expiring' || (id === 'page.expiring' && (type === 'denied' || ahead.days)));
  // The Expiring Soon page is for sales only; the answer is for anyone with a member list.
  if (expiring && isAllowed('data.expiring')) return { type: 'answer', id: 'data.expiring' };
  return whole.type === 'answer' || undated.type === 'none' ? whole : undated;
}

/** Memberships that are already over: "who expired", not "who is expiring". */
const ENDED_WORDS = /(?:^| )(?:expired|ended|خلص|خلصت|خلصوا|انتهي|انتهت|منتهيه|المنتهيه|5eles|5elset|5elso)(?= |$)/;
const EXPORT_WORDS = /(?:^| )(?:export|تصدير|اصدر|طلع(?:لي)? شيت|talla3(?:ly)? sheet)(?= |$)/;
const EXPORTERS = ['Owner', 'General Manager']; // canExportExcel() in components/ExportExcelButton.jsx

/** The words of a message in any order, and whether it asks for a number. */
const wordKey = (text) => `${COUNTS.test(fold(text))} ${tokens(text).sort().join(' ')}`;
const KNOWN = new Set(DOCS.flatMap(({ phrases }) => phrases.map(wordKey)));

/** "Who paid" and "who has not paid" are one question to the matcher. Only the second is about unpaid money. */
const PAID = /(?:^| )(?:paid|pay|pays|دفع|دفعوا|بيدفع|dafa3|dafa3o)(?= |$)/;
const NEGATED = /(?:^| )(?:not|never|no|didnt|didn|hasnt|hasn|havent|haven|dont|don|لسه|لم|lesa|lessa|yet|late|overdue|still)(?= |$)/;
/** Closing the drawer is not recorded. Names, and the shop's cash alone, are more than the payments answer has. */
const NOT_ALL_PAYMENTS = /(?:^| )(?:who|مين|meen|drawer|shop|bar|store|till|درج|الدرج|المحل|البار|dorg|ma7al)(?= |$)/;

/** A question about data that says more than these entries answer: "discounts per rep" is not "discounts". */
function saysMore(text, rest, ids, parts) {
  const message = fold(text);
  const splits = SPLITS.test(message);
  if (ids[0] === 'data.unpaid' && PAID.test(message) && !NEGATED.test(message)) return true;
  if (ids[0] === 'data.payments' && NOT_ALL_PAYMENTS.test(message)) return true;
  if (HOW_TO.test(message) || !(splits || ASKS.test(message))) return false;
  if (parts && !splits && ids.some((id) => MONEY.includes(id))) return false; // "without the shop" is part of the revenue answer
  if (KNOWN.has(wordKey(text)) || KNOWN.has(wordKey(rest)) || (!splits && IDLE.test(message))) return false;
  if (COUNTS.test(message) && !ids.some((id) => BY_ID.get(id).answer)) return true; // a page is not a number
  return ids.every((id) => Math.min(leftover(INDEX, id, rest), leftover(INDEX, id, text)) > 0);
}

/** Someone without the whole team's numbers gets a no, with their own numbers next to it. */
function teamAnswer(id, ctx, messages, asked) {
  if (describe(id, ctx)) return answerWith(id, ctx, messages, asked);
  const own = { [TEAM_ID.rep]: 'data.my-sales', [TEAM_ID.coach]: 'data.my-clients' }[id];
  return { ...denied(id, ctx), entries: [describe(own, ctx)].filter(Boolean) };
}

/**
 * ctx: { user, hasFeature, hasSessions, today, branchId }. branchId: the branch selected, if one is. messages: the chat so far, for "and last month?".
 * A reply for which needsAi() is true is only the fallback: the caller asks the AI model first.
 */
export function ask(text, ctx, messages = []) {
  const chat = SMALL_TALK_TYPE.get(fold(text));
  if (chat) return chat === 'now' ? { type: chat, at: Date.now() } : { type: chat };
  const team = teamIn(text, { isWord });
  // Pay is not recorded for anyone, and is nobody else's business.
  if (team?.pay) return describe('data.revenue', ctx) ? { type: 'untracked' } : denied('data.revenue', ctx);
  if (team) {
    const { period, unread } = parsePeriod(text, messages.findLast(({ type }) => type === 'data')?.query.period);
    const before = beingDiscussed(messages);
    const kept = !period && before?.id === TEAM_ID[team.kind] && !before.query.implied ? before.query.period : null; // "and coach Sara?"
    return teamAnswer(TEAM_ID[team.kind], ctx, messages, { period: period || kept, unread, name: team.name, lacks: team.lacks, pace: team.pace });
  }
  const away = awayIn(text);
  if (away) return answerWith('data.away', ctx, messages, away);
  const pack = packageIn(text);
  if (pack && describe('data.packages', ctx)) return answerWith('data.packages', ctx, messages, pack);
  const person = personIn(text, { isWord, last: lastPerson(messages) });
  if (person) return answerWith(PERSON.id, ctx, messages, { person });
  const last = beingDiscussed(messages);
  const change = last && followUp(text, last);
  if (change?.untracked) return { type: 'untracked' };
  if (change) {
    const { period, implied, ahead, parts } = last.query;
    const asked = { name: last.query.name, spec: last.query.spec, ahead: period && change.period ? null : ahead, parts, keepParts: last.query.keepParts || Boolean(change.parts), ...change };
    if (!asked.period && !implied) asked.period = period;
    const reply = answerWith(last.id, ctx, messages, asked);
    // Same dates: the numbers are already here.
    return reply.type === 'data' && !change.period && !change.ahead && last.data ? { ...reply, data: last.data, from: last.from } : reply;
  }
  const { period, rest, unread } = parsePeriod(text, last?.query.period);
  const ahead = parseAhead(text);
  // "How much does it cost" is not about the gym's own costs.
  if (asksForCosts(rest) && !/(?:^| )(?:cost|bill)s?(?= |$)/.test(rest)) return describe('data.revenue', ctx) ? { type: 'untracked' } : denied('data.revenue', ctx);
  if (EXPORT_WORDS.test(fold(text)) && !EXPORTERS.includes(ctx.user?.role)) return { type: 'denied', title: tr('Excel export'), entries: [] };
  const result = understand(text, { period, rest, ahead }, (id) => Boolean(describe(id, ctx)));
  const asked = { period, ahead: ahead.days, parts: partsAsked(rest), unread: Boolean(unread && !ahead.days), ended: !ahead.days && ENDED_WORDS.test(fold(text)) };
  // "Expired" and "expiring" are one word to the matcher. Without dates the Expired members page answers it, when the person has it.
  if (asked.ended && !asked.unread && (result.ids || [result.id]).every((id) => ENDINGS.includes(id)) && describe('data.expiring', ctx)) {
    Object.assign(result, { type: 'answer', id: !period && describe('page.expired', ctx) ? 'page.expired' : 'data.expiring', ids: null });
  }
  if (WRITING.test(fold(text)) && (/birthday|campaign|ميلاد|حمله|7amla/.test(fold(text)) || (result.ids || [result.id]).some((id) => MARKETING.some((answer) => answer.id === id)))) return { type: 'none', asked };
  const other = result.type === 'denied' && insteadOf(result.id, ctx, rest);
  if (other) return answerWith(other, ctx, messages, asked);
  const ids = result.ids || [result.id].filter(Boolean);
  const more = ids.length > 0 && saysMore(text, ahead.days && LOOKS_AHEAD.includes(ids[0]) ? ahead.rest : rest, ids, asked.parts);
  if (result.type === 'denied') return more ? { ...denied(result.id, ctx), asked, unsure: true } : denied(result.id, ctx);
  if (result.type === 'none') return unread && last ? { type: 'unread' } : { type: 'none', asked };
  if (asked.unread && ids.some((id) => BY_ID.get(id).answer)) return more && SPLITS.test(fold(text)) ? { type: 'unread', asked, unsure: true } : { type: 'unread' };
  if (result.type === 'answer' && !more) return answerWith(result.id, ctx, messages, asked);
  return { type: 'choices', entries: ids.map((id) => describe(id, ctx)), asked, question: text, unsure: more || result.unsure };
}

/** "None of these": the AI model gets the question, unless these choices are already what is left after asking it. */
export const rejected = ({ asked, question, entries, unsure }) => (unsure === false
  ? { type: 'no' }
  : { type: 'none', asked, question, skip: entries.map(({ id }) => id) });

/** True when the built-in answers are used up: nothing found, or only entries that miss part of the question. */
export const needsAi = ({ type, unsure }) => type === 'none' || Boolean(unsure);

/**
 * What the AI model gets: the new message, the earlier ones it answered itself, and which question a number
 * answer was for, with its dates, so "and by package?" makes sense. Never the numbers, and never who was looked up.
 * skip: entries the person already said no to.
 */
export function aiRequest(message, ctx, messages = [], skip = []) {
  return {
    message,
    history: messages.flatMap(({ type, id, query, question, text }, index) => {
      if (type === 'chat') return [{ mine: true, text: question }, { mine: false, text }];
      const before = messages[index - 1];
      if (type !== 'data' || id === PERSON.id || query.name || !before?.mine) return [];
      const { from, to } = query.period || {};
      const reply = query.spec ? `QUERY: ${JSON.stringify({ ...query.spec, from, to })}` : `OPEN: ${id}${from ? ` (${from} to ${to})` : ''}`;
      return [{ mine: true, text: before.text }, { mine: false, text: reply }];
    })
      .slice(-6),
    entries: ENTRIES.filter(({ id }) => !skip.includes(id) && describe(id, ctx)).map(({ id, title }) => ({ id, title })),
  };
}

/** The AI's { id }, { spec } or { text } as a reply, or the fallback when it had nothing. */
export function aiReply({ id, spec, text } = {}, fallback, ctx, messages = []) {
  if (spec) return answerWith(CUSTOM.id, ctx, messages, { ...fallback.asked, spec });
  if (id && describe(id, ctx)) return answerWith(id, ctx, messages, fallback.asked);
  // No longer unsure: "yes" to these choices must not ask the AI again.
  return text ? { type: 'chat', text } : { ...fallback, unsure: false };
}

export const fetchAnswer = ({ id, query }, api, ctx) => BY_ID.get(id).answer.fetch(api, query, ctx);

/** The finished text of a data answer: { text, rows, notes, chips }, or { denied }. */
export function renderAnswer({ id, query, data }, ctx, f) {
  const { answer } = BY_ID.get(id);
  const { rows = [], notes = [], chips = [], ...reply } = answer.reply(data, query, f);
  const next = (answer.next || []).filter((other) => describe(other, ctx)).map((other) => f.t(NEXT_QUESTIONS[other] || QUESTIONS[other]));
  return { ...reply, rows, notes: notes.filter(Boolean), chips: [...new Set([...chips, ...next].filter(Boolean))] };
}

/** [{ entry, question }] for this person's role, leaving out anything their account or plan does not have. */
export function suggestionsFor(ctx) {
  return (CHIPS[ctx.user?.role] || [])
    .map((id) => ({ entry: describe(id, ctx), question: QUESTIONS[id] }))
    .filter((item) => item.entry);
}

/** Entry ids that fit a search, for the Guides dialog. */
export function matchingIds(query) {
  return new Set(rank(INDEX, query).map((row) => row.id));
}
