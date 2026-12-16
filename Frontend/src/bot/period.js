/**
 * Finds the period in a typed question ("last week", "الشهر اللي فات", "a5er 7 ayam").
 * Pure: the caller passes today's date (Cairo) as YYYY-MM-DD.
 */
import { tr } from '../i18n/translate.js';
import { fold } from './match.js';

const DAY_MS = 86400000;
const toMs = (key) => Date.parse(`${key}T00:00:00Z`);
const toKey = (ms) => new Date(ms).toISOString().slice(0, 10);
export const addDays = (key, n) => toKey(toMs(key) + n * DAY_MS);
/** Days from one date to another, counting both. */
export const daysIn = (from, to) => Math.round((toMs(to) - toMs(from)) / DAY_MS) + 1;

const weekdayOf = (key) => new Date(toMs(key)).getUTCDay();
const monthEnd = (year, month) => toKey(Date.UTC(year, month, 0));
/** The date, or null when it does not exist, such as 31 February. */
const dateKey = (year, month, day) => {
  const key = toKey(Date.UTC(year, month - 1, day));
  return Number(key.slice(8)) === day ? key : null;
};

/** The last date up to `latest` that a typed point names: { d, m, y }, { weekday, last } or { inDays }. */
function pointStart(point, latest, today) {
  if (point.inDays) return addDays(today, point.inDays);
  if (point.weekday !== undefined) {
    const back = (weekdayOf(latest) - point.weekday + 7) % 7;
    return addDays(latest, -(back || (point.last ? 7 : 0)));
  }
  if (point.y) return dateKey(point.y, point.m, point.d || 1);
  const year = Number(latest.slice(0, 4));
  // Eight years back always holds a 29 February.
  for (let y = year; y >= year - 8; y -= 1) {
    const key = dateKey(y, point.m, point.d || 1);
    if (key && key <= latest) return key;
  }
  return null;
}

/** A point without a day is the whole month, quarter or year. */
const pointEnd = (point, start) => (point.m && !point.d ? monthEnd(Number(start.slice(0, 4)), point.lastMonth || point.m) : start);

/**
 * Typed dates as { from, to }, or null when they do not exist. Without a year they are the last ones that started,
 * or with `ahead` the next ones that have not ended.
 */
function resolveDates({ start, end, since, ahead }, today) {
  const fixYear = (point) => (point?.y === 'last' ? { ...point, y: Number(today.slice(0, 4)) - 1 } : point);
  const first = fixYear(start);
  const last = fixYear(end);
  const build = (latest) => {
    const from = pointStart(first, last?.y && !first.y ? pointStart(last, latest, today) || latest : latest, today);
    if (!from) return null;
    if (since) return { from, to: today };
    if (!last) return { from, to: pointEnd(first, from) };
    // The end is the first such date from the start on.
    const until = pointStart(last, addDays(from, last.weekday === undefined ? 365 : 6), today);
    return until && { from, to: pointEnd(last, until) };
  };
  const found = build(today);
  const open = !first.y && !last?.y && !first.last && !first.inDays && !since;
  return ahead && open && found?.to < today ? build(addDays(today, first.weekday === undefined ? 365 : 6)) : found;
}

/** First and last day of a whole period. offset 0 is the current one, -1 the one before. Weeks start on Monday. */
function bounds({ unit, offset, n, range }, today) {
  if (unit === 'day') return [addDays(today, offset), addDays(today, offset)];
  if (unit === 'days') {
    const to = addDays(today, offset * n);
    return [addDays(to, 1 - n), to];
  }
  if (unit === 'week') {
    const monday = addDays(today, -((new Date(toMs(today)).getUTCDay() + 6) % 7) + offset * 7);
    return [monday, addDays(monday, 6)];
  }
  const [year, month] = today.split('-').map(Number);
  if (unit === 'range') return [addDays(range.from, offset * n), addDays(range.to, offset * n)];
  if (unit === 'quarter') {
    const first = Math.floor((month - 1) / 3) * 3 + offset * 3;
    return [toKey(Date.UTC(year, first, 1)), toKey(Date.UTC(year, first + 3, 0))];
  }
  if (unit === 'year') return [`${year + offset}-01-01`, `${year + offset}-12-31`];
  return [toKey(Date.UTC(year, month - 1 + offset, 1)), toKey(Date.UTC(year, month + offset, 0))];
}

/**
 * Adds the dates, and the period to compare with. An unfinished period is compared with as many days of the one before.
 * ahead: typed dates may be still to come. Null when the dates do not exist.
 */
export function withDates({ month, ahead = false, ...period }, today) {
  if (period.unit === 'dates' || (month && ahead)) {
    const range = resolveDates({ ...(month ? { start: { m: month } } : period), ahead }, today);
    if (!range || range.from > range.to) return null;
    return withDates({ unit: 'range', offset: 0, n: daysIn(range.from, range.to), range }, today);
  }
  // "In November" is the last one that has started.
  if (month) period.offset = -((Number(today.slice(5, 7)) - month + 12) % 12);
  const [from, end] = bounds(period, today);
  const to = end > today ? today : end;
  const [prevFrom, prevEnd] = bounds({ ...period, offset: period.offset - 1 }, today);
  const sameLength = addDays(prevFrom, daysIn(from, to) - 1);
  const prevTo = to < end && sameLength < prevEnd ? sameLength : prevEnd;
  return { ...period, from, to, end, prevFrom, prevTo };
}

const NUMBERS = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, ten: 10 };
const NUMBER = `\\d{1,3}|${Object.keys(NUMBERS).join('|')}`;
const UNIT_WORDS = {
  day: 'day|days|يوم|ايام|yom|ayam|ayyam',
  week: 'week|weeks|اسبوع|اسابيع|osbo3|esbo3|osboo3|esboo3|asabee3',
  month: 'month|months|شهر|شهور|shahr|shohoor',
  quarter: 'quarter|ربع|rob3',
  year: 'year|سنه|عام|sana',
  twoWeeks: 'اسبوعين|osbo3een|esbo3een',
  twoMonths: 'شهرين|shahreen',
};
const UNIT_DAYS = { day: 1, week: 7, month: 30, quarter: 90, year: 365, twoWeeks: 14, twoMonths: 60 };
const ALL_UNITS = Object.values(UNIT_WORDS).join('|');
// "الايام اللي فاتت" is not yesterday, so "this" and "last" take one unit only.
const ONE_UNIT = ALL_UNITS.split('|').filter((word) => !/^(days|weeks|months|ايام|اسابيع|شهور|ayam|ayyam|asabee3|shohoor)$/.test(word)).join('|');
const unitOf = (word) => Object.keys(UNIT_WORDS).find((unit) => UNIT_WORDS[unit].split('|').includes(word));
const countOf = (word) => (word ? NUMBERS[word] || Number(word) : 1);

const THE = '(?:ال|(?:el|the) )?';
const LAST_AFTER = '(?:(?:اللي|elly|elli|ely|illi|el) )?(?:فات|فاتت|فاتوا|عدي|عدت|الماضي|الماضيه|الفايت|الفايته|fat|fatet|fato|fatt|madi|mady)';
const THIS_AFTER = 'ده|دا|دي|الحالي|الحاليه|da|di|dah|dy';
const BEFORE_AFTER = '(?:(?:اللي|elly|elli|ely|illi|el) )(?:قبله|قبلها|قبل ده|قبل كده|ablo|ably|ablaha|2ablo|2abl keda)';

const lastDays = (n, word) => ({ unit: 'days', offset: 0, n: countOf(n) * UNIT_DAYS[unitOf(word)] });
const at = (offset) => (word) => {
  const unit = unitOf(word);
  return unit.startsWith('two') ? { unit: 'days', offset: 0, n: UNIT_DAYS[unit] } : { unit, offset };
};

const MONTHS = ['january|jan|يناير', 'february|feb|فبراير', 'in march|of march|for march|مارس', 'april|apr|ابريل', 'in may|of may|for may|مايو', 'june|يونيو|يونيه', 'july|يوليو|يوليه', 'august|aug|اغسطس', 'september|sep|sept|سبتمبر', 'october|oct|اكتوبر', 'november|nov|نوفمبر', 'december|dec|ديسمبر'];
const MONTH = MONTHS.join('|');
const monthNamed = (word, number) => ({ unit: 'month', offset: 0, month: number ? Number(number) : MONTHS.findIndex((names) => names.split('|').includes(word)) + 1 });
/** Dates this file cannot read: "5 November", "since Monday", "2024". */
const UNREAD = new RegExp(` (?:\\d{1,2} (?:${MONTH})|(?:${MONTH}) \\d{1,4}|(?:last )?(?:mon|tues|wednes|thurs|fri|satur|sun)day|since|between|20\\d\\d|من يوم|(?:يوم )?(?:ال)?(?:اتنين|اثنين|تلات|ثلاثاء|اربع|اربعاء|خميس|جمعه|سبت))(?= )`);

// ── Exact dates ──────────────────────────────────────────────────────────────

// "March" and "may" are ordinary words, so on their own they need "in". Next to a day or a year they do not.
const DATE_MONTHS = MONTHS.map((names) => names.replace(/^in (\w+)\|of \w+\|for \w+/, '$1'));
const DATE_MONTH = DATE_MONTHS.join('|');
const monthOf = (word) => DATE_MONTHS.findIndex((names) => names.split('|').includes(word)) + 1;
const WEEKDAYS = ['sunday|ال(?:احد|حد)|yom el 7ad', 'monday|ال(?:اتنين|اثنين)|yom el etneen', 'tuesday|ال(?:تلات|ثلاثاء)|yom el talat', 'wednesday|ال(?:اربع|اربعاء)|yom el arba3', 'thursday|الخميس|yom el 5amees', 'friday|الجمعه|yom el gom3a', 'saturday|السبت|yom el sabt'];
const DAY_NUMBER = '(\\d{1,2})(?:st|nd|rd|th)?';
const YEAR = '(?: (?:of )?(20[1-3]\\d|last year|السنه اللي فاتت|el sana elly fatet))?';
const yearOf = (word) => word && { y: /^\d/.test(word) ? Number(word) : 'last' };
const FROM = '(?:from|between|من|بين|men|mn|min|ben)';
const TO = '(?:and|to|until|till|through|ل|لحد|لغايه|الي|حتي|و|l|le|la7ad|le7ad|w)';
const pattern = (source) => new RegExp(` و?(?:${source})(?= )`, 'g');

/** "1 to 10 december" and "december 1 to 10" share one month. */
const SHARED_MONTH = [
  [pattern(`(?:${FROM} )?${DAY_NUMBER} ${TO} ${DAY_NUMBER} (?:of |شهر )?(${DATE_MONTH})${YEAR}`), (_, a, b, month, year) => ` from ${a} ${month} to ${b} ${month}${year ? ` ${year}` : ''}`],
  [pattern(`(?:${FROM} )?(${DATE_MONTH}) ${DAY_NUMBER} ${TO} ${DAY_NUMBER}(?! (?:of )?(?:${DATE_MONTH}) )${YEAR}`), (_, month, a, b, year) => ` from ${a} ${month} to ${b} ${month}${year ? ` ${year}` : ''}`],
];
const POINTS = [
  [pattern(`(?:the )?${DAY_NUMBER} (?:of |شهر )?(${DATE_MONTH})${YEAR}`), (d, month, year) => ({ d: Number(d), m: monthOf(month), ...yearOf(year) })],
  [pattern(`(${DATE_MONTH}) ${DAY_NUMBER}${YEAR}`), (month, d, year) => ({ d: Number(d), m: monthOf(month), ...yearOf(year) })],
  [pattern(`(?:month of |شهر )?(${DATE_MONTH}) (?:of )?(20[1-3]\\d|last year|السنه اللي فاتت|el sana elly fatet)`), (month, year) => ({ m: monthOf(month), ...yearOf(year) })],
  [pattern(`q([1-4])${YEAR}`), (n, year) => ({ m: n * 3 - 2, lastMonth: n * 3, ...yearOf(year) })],
  ...WEEKDAYS.map((names, weekday) => [
    // "Next friday" is left alone, so it is never read as the last one.
    pattern(`(?<! (?:next|coming|this|every|each|كل|kol) )(?:(last|past) )?(?:(?:يوم|yom) )?(?:${names})(?: (${LAST_AFTER}))?(?! (?:(?:اللي|elly|el) )?(?:ال)?(?:جاي|gay) )`),
    (before, after) => ({ weekday, ...((before || after) && { last: true }) }),
  ]),
  [pattern('(?:(?:year|سنه|sanat|عام) )?(20[1-3]\\d)'), (year) => ({ y: Number(year), m: 1, lastMonth: 12 })],
  [pattern('tomorrow|بكره|بكرا|bokra|bukra'), () => ({ inDays: 1 })],
];
const POINT = '@(\\d)';
const DATES = [
  [`(?:${FROM} )?${POINT} ${TO} ${POINT}`, (a, b) => ({ start: a, end: b })],
  [`(?:since|from|starting|من|منذ|men|mn|min)(?: (?:اول|يوم|yom))? ${POINT}(?: ${TO} (?:now|today|دلوقتي|النهارده|delwa2ty|el naharda))?`, (a) => ({ start: a, since: true })],
  [`(?:(?:on|in|for|of|during|في|يوم|fi|yom) )*${POINT}`, (a) => ({ start: a })],
].map(([source, read]) => [new RegExp(` و?(?:${source})(?= )`), read]);

/** 5/11/2026, 5/11 and 2026-11-05 in words. Days come first. 24/7 is not a date. */
function spellDates(text) {
  const word = (month) => DATE_MONTHS[month - 1]?.split('|')[0];
  const spell = (whole, d, m, y) => (word(Number(m)) && d >= 1 && d <= 31 ? ` ${Number(d)} ${word(Number(m))} ${y ? (y.length === 2 ? `20${y}` : y) : ''} ` : whole);
  return String(text || '')
    .replace(/[\u0660-\u0669]/g, (digit) => digit.charCodeAt(0) - 0x0660)
    .replace(/(?<!\d)(20\d\d)-(\d{1,2})-(\d{1,2})(?!\d)/g, (whole, y, m, d) => spell(whole, d, m, y))
    .replace(/(?<![\d/.-])(\d{1,2})([/.-])(\d{1,2})\2(20\d\d|\d\d)(?![\d/.-])/g, (whole, d, _, m, y) => spell(whole, d, m, y))
    .replace(/(?<![\d/.])(?!24\/7)(\d{1,2})\/(\d{1,2})(?![\d/.])/g, (whole, d, m) => spell(whole, d, m))
    .replace(/(\d)\s*[-–—]\s*(?=\d)/g, '$1 to ');
}

/** { period, rest } for a message with exact dates, or null. Dates it can only read in part are left to UNREAD. */
function parseDates(text) {
  let message = ` ${fold(spellDates(text))} `.replace(/ ([لو])(?=\d)/g, ' $1 ')
    .replace(/ لل(?=(?:احد|حد|اتنين|اثنين|تلات|ثلاثاء|اربع|اربعاء|خميس|جمعه|سبت) )/g, ' ل ال')
    .replace(/(?<= \d{1,2}) (?:شهر|shahr) (1[0-2]|[1-9])(?= )/g, (_, number) => ` ${DATE_MONTHS[number - 1].split('|')[0]}`);
  for (const [from, to] of SHARED_MONTH) message = message.replace(from, to);
  const points = [];
  const mark = (point) => ` @${points.push(point) - 1}`;
  for (const [from, read] of POINTS) message = message.replace(from, (_, ...groups) => mark(read(...groups)));
  const month = `(${DATE_MONTH})`;
  message = message
    .replace(new RegExp(` ${FROM} ${month} ${TO} ${month}(?= )`), (_, a, b) => ` from${mark({ m: monthOf(a) })} to${mark({ m: monthOf(b) })}`)
    .replace(new RegExp(` (?:since|منذ|من اول) ${month}(?= )`), (_, a) => ` since${mark({ m: monthOf(a) })}`);
  if (!points.length || points.length > 2 || points.some(({ d }) => d === 0 || d > 31)) return null;
  for (const [from, read] of DATES) {
    const match = from.exec(message);
    if (!match) continue;
    const rest = message.replace(match[0], ' ').trim().replace(/ +/g, ' ');
    if (rest.includes('@')) return null;
    return { period: { unit: 'dates', offset: 0, ...read(...match.slice(1).map((index) => points[index])) }, rest };
  }
  return null;
}

// Tried in order on folded text. `before` means one step back from the period already being discussed.
const RULES = [
  [`(?:the )?day before yesterday|اول امبارح|awel embare7`, () => ({ unit: 'day', offset: -2 })],
  [`today|${THE}(?:نهارده|انهارده|naharda|nharda|enaharda)|اليوم ده`, () => ({ unit: 'day', offset: 0 })],
  ['yesterday|امبارح|مبارح|البارح|امس|embare7|imbare7|mbare7|embar7|embareh', () => ({ unit: 'day', offset: -1 })],
  [`(?:(?:in|over|for|during) )?(?:the )?(?:last|past|previous) (${NUMBER}) (days|weeks|months)`, lastDays],
  [`(?:في )?(?:اخر|a5er|akher) (?:(\\d{1,3}) )?(${ALL_UNITS})`, lastDays],
  [`${THE}(\\d{1,3}) (${ALL_UNITS}) (?:${LAST_AFTER})`, lastDays],
  ['(?:the )?(week|month|quarter|year) before last', at(-2)],
  ['(?:the )?(day|week|month|quarter|year) before(?: that| this| it)?', (word) => ({ unit: unitOf(word), before: true })],
  ['(?:the )?(?:one|period) before(?: that| this| it)?|before that', () => ({ before: true })],
  ['(?:this|current) (week|month|quarter|year)', at(0)],
  ['(?:last|past|previous) (week|month|quarter|year)', at(-1)],
  [`(?:هذا|هذه) ${THE}(${ONE_UNIT})`, at(0)],
  [`${THE}(${ONE_UNIT}) (?:${THIS_AFTER})`, at(0)],
  [`${THE}(${ONE_UNIT}) (?:${LAST_AFTER})`, at(-1)],
  [`${THE}(${ONE_UNIT}) (?:${BEFORE_AFTER})`, (word) => ({ unit: unitOf(word), before: true })],
  [BEFORE_AFTER, () => ({ before: true })],
  [`(?:(?:in|for|during|of|في|fi) )?(?:شهر |shahr |month )?(?:(${MONTH})|(?<=(?:شهر|shahr|month) )(1[0-2]|[1-9]))`, monthNamed],
].map(([source, read]) => [new RegExp(` و?(?:${source})(?= )`), read]);

/**
 * { period, rest, unread }: the period without dates (null when none was typed) and the folded message without its words.
 * unread: the message names a date this file cannot read.
 * base: the period of the last answer, for "the week before".
 */
export function parsePeriod(text, base = null) {
  const message = ` ${fold(text)} `;
  const exact = parseDates(text);
  if (exact) return UNREAD.test(` ${exact.rest} `) ? { period: null, rest: message.trim(), unread: true } : exact;
  if (UNREAD.test(message)) return { period: null, rest: message.trim(), unread: true };
  for (const [pattern, read] of RULES) {
    const match = pattern.exec(message);
    if (!match) continue;
    let period = read(...match.slice(1));
    if (period.before) {
      const sameKind = base && (!period.unit || period.unit === base.unit);
      if (!sameKind && !period.unit) continue;
      period = sameKind ? { unit: base.unit, n: base.n, offset: base.offset - 1, ...(base.range && { range: base.range }) } : { unit: period.unit, offset: -2 };
    }
    if (period.n === 0) continue;
    if (period.n > 366) period.n = 366; // the longest range the reports take
    const rest = message.replace(match[0], ' ').trim().replace(/ +/g, ' ');
    // "November last year": half of the date is still there.
    return { period, rest, ...(new RegExp(` (?:${MONTH})(?= )`).test(` ${rest} `) && { unread: true }) };
  }
  return { period: null, rest: message.trim() };
}

const AHEAD = [
  `(?:(?:in|over|within|for) )?(?:the )?(?:next|coming|upcoming) (?:(${NUMBER}) )?(${ALL_UNITS})`,
  `(?:within|in) (${NUMBER}) (days|weeks|months)`,
  `(?:(?:في|خلال) )?${THE}(?:(\\d{1,3}) )?(${ALL_UNITS}) (?:(?:اللي|elly|el) )?(?:ال)?(?:جاي|جايه|جايين|قادم|قادمه|قادمين|gay|gaya|gayeen)`,
  `(?:في|خلال) (\\d{1,3}) (${ALL_UNITS})`,
].map((source) => new RegExp(` و?(?:${source})(?= )`));

const SPAN = new RegExp(` (?:(?:in|for|over|since|من|في|بقاله|بقالهم|men|fi|ba2alo|ba2alhom) )?(?:(${NUMBER}|a|an|one) )?(${ALL_UNITS})(?= )`);

/** { days, rest }: a length without "last" or "next", as in "for 30 days" or "بقاله شهر". days is null when there is none. */
export function parseSpan(text) {
  const message = ` ${fold(text)} `;
  const match = SPAN.exec(message);
  if (!match) return { days: null, rest: message.trim() };
  return { days: (/^(?:a|an|one)$/.test(match[1]) ? 1 : countOf(match[1])) * UNIT_DAYS[unitOf(match[2])], rest: message.replace(match[0], ' ').trim().replace(/ +/g, ' ') };
}

/** { days, rest }: how far ahead was asked ("next 2 weeks" is 14), or days null. */
export function parseAhead(text) {
  const message = ` ${fold(text)} `;
  for (const pattern of AHEAD) {
    const match = pattern.exec(message);
    if (match) return { days: countOf(match[1]) * UNIT_DAYS[unitOf(match[2])], rest: message.replace(match[0], ' ').trim().replace(/ +/g, ' ') };
  }
  return { days: null, rest: message.trim() };
}

const NAMES = {
  day: [tr('today so far'), tr('yesterday'), tr('that day')],
  week: [tr('this week so far'), tr('last week'), tr('that week')],
  month: [tr('this month so far'), tr('last month'), tr('that month')],
  quarter: [tr('this quarter so far'), tr('last quarter'), tr('that quarter')],
  year: [tr('this year so far'), tr('last year'), tr('that year')],
  days: [tr('in the last {n} days'), tr('in the {n} days before'), tr('in those {n} days')],
  range: [tr('in these dates'), tr('in the {n} days before'), tr('in those {n} days')],
};
/** What the period is compared with: [while it is still running, once it is over]. */
const PREVIOUS_NAMES = {
  day: [tr('yesterday'), tr('the day before')],
  week: [tr('the same days last week'), tr('the week before')],
  month: [tr('the same days last month'), tr('the month before')],
  quarter: [tr('the same days last quarter'), tr('the quarter before')],
  year: [tr('the same days last year'), tr('the year before')],
  days: [tr('the {n} days before'), tr('the {n} days before')],
  range: [tr('the {n} days before'), tr('the {n} days before')],
};

/** One typed date is "that day", not "these dates". */
const oneDay = ({ unit, n }) => unit === 'range' && n === 1;
/** prevFrom is null when the dates run past today (specPeriod), and then "so far" would be wrong. */
export const periodName = ({ unit, offset, n, prevFrom }, t) => t(prevFrom === null ? NAMES.range[0] : oneDay({ unit, n }) ? NAMES.day[2] : NAMES[unit][Math.min(-offset, 2)], { n });
export const previousName = ({ unit, offset, n }, t) => t(oneDay({ unit, n }) ? PREVIOUS_NAMES.day[1] : PREVIOUS_NAMES[unit][offset === 0 ? 0 : 1], { n });
