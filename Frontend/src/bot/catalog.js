import AR from '../i18n/ar.js';
import { canSeeRoute } from '../lib/canSeeRoute.js';
import { tutorialSections, visibleSteps } from '../tutorials/tutorial-data.js';
import { ANSWERS } from './answers.js';
import { CUSTOM, routesFor, specPeriod } from './custom.js';
import { followUp, partsAsked } from './followUp.js';
import { buildIndex, fold, leftover, rank, resolve, tokens } from './match.js';
import { parseAhead, parsePeriod, withDates } from './period.js';
import { PHRASES } from './phrases.js';

/** Pages no guide opens yet: the bot can only link to them. */
const PAGES = [
  { id: 'page.expiring', title: 'Expiring Soon', route: '/sales/expiring' },
  { id: 'page.expired', title: 'Expired members', route: '/reports/expired' },
  { id: 'page.app-inbox', title: 'App inbox', route: '/app-inbox' },
  { id: 'page.app-notifications', title: 'App notifications', route: '/app-notifications' },
  { id: 'page.task-requests', title: 'Task assignment requests', route: '/tasks/requests' },
  { id: 'page.coach-classes', title: 'My Sessions', route: '/coach/classes' },
  { id: 'page.pt-clients', title: 'PT Clients', route: '/coach/clients' },
  { id: 'page.foods', title: 'Foods', route: '/coach/foods' },
  { id: 'page.exercises', title: 'Exercises', route: '/coach/exercises' },
  { id: 'page.adherence', title: 'Adherence', route: '/coach/adherence' },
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
  ...ANSWERS.map((answer) => ({ id: answer.id, title: answer.title, answer })),
];

// CUSTOM answers what the AI model turned into a spec. It is never matched or offered by itself.
const BY_ID = new Map([...ENTRIES, { id: CUSTOM.id, title: CUSTOM.title, answer: CUSTOM }].map((entry) => [entry.id, entry]));

/** Suggested questions, in the words the person would send. */
export const QUESTIONS = {
  'add-member': 'How do I add a member?',
  'add-guest': 'How do I add a new guest?',
  'data.summary': 'How is the gym doing?',
  'data.revenue': 'How much did the gym make last week?',
  'data.new-members': 'How many people joined this month?',
  'data.check-ins': 'How many check-ins this week?',
  'data.expiring': 'How many memberships are expiring soon?',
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
  'page.pt-clients': 'Where are my PT clients?',
  'assign-tasks': 'How do I assign a task?',
  'create-coach': 'How do I add a coach?',
  'coach-targets': 'Where are the coach targets?',
  'page.coach-classes': 'Who is booked in my classes?',
  'my-tasks': 'What are my tasks today?',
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
  'data.revenue': 'How much did the gym make this month?',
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
  Owner: ['data.summary', 'data.revenue', 'add-member', 'package-requests', 'create-staff', 'access-control'],
  'General Manager': ['data.summary', 'data.revenue', 'add-member', 'package-requests', 'create-staff', 'session-schedule'],
  'Sales Manager': ['data.new-members', 'data.check-ins', 'add-member', 'page.expiring', 'sales-requests', 'manager-call-center', 'packages'],
  Sales: ['add-guest', 'page.expiring', 'my-call-center', 'request-package', 'data.expiring', 'member-freeze'],
  Receptionist: ['check-in', 'add-member', 'data.expiring', 'member-freeze', 'drop-ins', 'member-packages'],
  'Head Coach': ['coach-checkin', 'page.pt-clients', 'data.expiring', 'assign-tasks', 'create-coach', 'coach-targets'],
  Coach: ['coach-checkin', 'page.pt-clients', 'data.expiring', 'page.coach-classes', 'my-tasks', 'page.exercises'],
  Accountant: ['data.revenue', 'accounting-dashboard', 'contracts', 'refund-package', 'payment-plans', 'package-requests'],
  Retail: ['retail-pos', 'retail-sales', 'contacts'],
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
const MONEY = ['data.revenue', 'data.counted', 'data.membership-sales', 'data.best-sales-day', 'data.summary'];

/** "Not for your account", with their own sales page for a Sales rep who asked about money. */
export function denied(id, ctx) {
  const own = ctx.user?.role === 'Sales' && MONEY.includes(id) && describe(OWN_NUMBERS, ctx);
  return { type: 'denied', title: BY_ID.get(id).title, entries: own ? [own] : [] };
}

/** Replies that do not change what is being talked about. */
const ASIDES = ['hello', 'thanks', 'help', 'bye', 'now', 'yes', 'no', 'untracked', 'failed', 'unread', 'chat'];

/** The data answer a short follow-up belongs to, or null once the talk moved on. */
function beingDiscussed(messages) {
  const last = messages.findLast((message) => !message.mine && !ASIDES.includes(message.type) && message.id !== 'data.counted');
  return last?.type === 'data' ? last : null;
}

/**
 * A reply for one entry. Data entries come back as { type: 'data', id, query } for the caller to fetch.
 * asked: what the message said besides the question: { period, ahead, parts, keepParts, unread, spec }.
 */
export function answerWith(id, ctx, messages = [], asked = {}) {
  const entry = describe(id, ctx);
  if (!entry) return denied(id, ctx);
  if (!entry.data) return { type: 'answer', entries: [entry] };
  if (id === CUSTOM.id) {
    const { spec } = asked;
    if (asked.unread && !spec.from) return { type: 'unread' };
    const route = routesFor(spec).find((path) => canSeeRoute(ctx.user, ctx.hasFeature, path)) || null;
    return { type: 'data', id, entries: [{ ...entry, route }], query: { spec, ...specPeriod(spec, asked.period, ctx.today) } };
  }
  // Other dates than the ones asked for would look like an answer.
  if (asked.unread) return { type: 'unread' };
  const period = asked.period || BY_ID.get(id).answer.defaultPeriod || { unit: 'month', offset: 0 };
  return {
    type: 'data',
    id,
    entries: [entry],
    query: {
      period: withDates(period, ctx.today),
      implied: !asked.period && !BY_ID.get(id).answer.defaultPeriod,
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

/** "Refund" fits a guide and a number equally well. Unless a number was asked for, the guide is meant. */
function find(text, isAllowed) {
  const result = resolve(INDEX, text, isAllowed);
  if (result.type !== 'choices' || ASKS.test(fold(text))) return result;
  const guide = resolve(GUIDES, text, isAllowed);
  return guide.type === 'answer' || guide.ids?.length === 1 ? guide : result;
}

/** The entry a message asks for. Data questions are matched without their dates, everything else as typed. */
function understand(text, { period, rest, ahead }, isAllowed) {
  const isData = ({ type, id }) => (type === 'answer' || type === 'denied') && Boolean(BY_ID.get(id).answer);
  // "Refunds last month" wants the number: nobody puts dates on a how-to question.
  if (period || COUNTS.test(rest)) {
    const [number] = rank(DATA, rest).filter((row) => isAllowed(row.id));
    const [page] = rank(GUIDES, rest);
    if (number?.score >= 0.6 && number.score >= (page?.score || 0)) return { type: 'answer', id: number.id };
  }
  const whole = find(text, isAllowed);
  const undated = rest === fold(text) ? whole : find(rest, isAllowed);
  if (isData(undated)) return undated;
  const expiring = [whole, undated, ahead.days ? find(ahead.rest, isAllowed) : whole]
    .some(({ type, id }) => id === 'data.expiring' || (id === 'page.expiring' && (type === 'denied' || ahead.days)));
  // The Expiring Soon page is for sales only; the answer is for anyone with a member list.
  if (expiring && isAllowed('data.expiring')) return { type: 'answer', id: 'data.expiring' };
  return whole.type === 'answer' || undated.type === 'none' ? whole : undated;
}

/** The words of a message in any order, and whether it asks for a number. */
const wordKey = (text) => `${COUNTS.test(fold(text))} ${tokens(text).sort().join(' ')}`;
const KNOWN = new Set(DOCS.flatMap(({ phrases }) => phrases.map(wordKey)));

/** A question about data that says more than these entries answer: "discounts per rep" is not "discounts". */
function saysMore(text, rest, ids, parts) {
  const message = fold(text);
  const splits = SPLITS.test(message);
  if (HOW_TO.test(message) || !(splits || ASKS.test(message))) return false;
  if (parts && !splits && ids.some((id) => MONEY.includes(id))) return false; // "without the shop" is part of the revenue answer
  if (KNOWN.has(wordKey(text)) || KNOWN.has(wordKey(rest))) return false;
  if (COUNTS.test(message) && !ids.some((id) => BY_ID.get(id).answer)) return true; // a page is not a number
  return ids.every((id) => Math.min(leftover(INDEX, id, rest), leftover(INDEX, id, text)) > 0);
}

/**
 * ctx: { user, hasFeature, hasSessions, today }. messages: the chat so far, for "and last month?".
 * A reply for which needsAi() is true is only the fallback: the caller asks the AI model first.
 */
export function ask(text, ctx, messages = []) {
  const chat = SMALL_TALK_TYPE.get(fold(text));
  if (chat) return chat === 'now' ? { type: chat, at: Date.now() } : { type: chat };
  const last = beingDiscussed(messages);
  const change = last && followUp(text, last);
  if (change?.untracked) return { type: 'untracked' };
  if (change) {
    const { period, implied, ahead, parts } = last.query;
    const asked = { spec: last.query.spec, ahead: period && change.period ? null : ahead, parts, keepParts: last.query.keepParts || Boolean(change.parts), ...change };
    if (!asked.period && !implied) asked.period = period;
    const reply = answerWith(last.id, ctx, messages, asked);
    // Same dates: the numbers are already here.
    return reply.type === 'data' && !change.period && !change.ahead && last.data ? { ...reply, data: last.data, from: last.from } : reply;
  }
  const { period, rest, unread } = parsePeriod(text, last?.query.period);
  const ahead = parseAhead(text);
  const result = understand(text, { period, rest, ahead }, (id) => Boolean(describe(id, ctx)));
  const asked = { period, ahead: ahead.days, parts: partsAsked(rest), unread: Boolean(unread && !ahead.days) };
  const ids = result.ids || [result.id].filter(Boolean);
  const more = ids.length > 0 && saysMore(text, rest, ids, asked.parts);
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
 * answer was for, with its dates, so "and by package?" makes sense. Never the numbers.
 * skip: entries the person already said no to.
 */
export function aiRequest(message, ctx, messages = [], skip = []) {
  return {
    message,
    history: messages.flatMap(({ type, id, query, question, text }, index) => {
      if (type === 'chat') return [{ mine: true, text: question }, { mine: false, text }];
      const before = messages[index - 1];
      if (type !== 'data' || !before?.mine) return [];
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
