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
  if (unit === 'year') return [`${year + offset}-01-01`, `${year + offset}-12-31`];
  return [toKey(Date.UTC(year, month - 1 + offset, 1)), toKey(Date.UTC(year, month + offset, 0))];
}

/** Adds the dates, and the period to compare with. An unfinished period is compared with as many days of the one before. */
export function withDates({ month, ...period }, today) {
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
  year: 'year|سنه|عام|sana',
  twoWeeks: 'اسبوعين|osbo3een|esbo3een',
  twoMonths: 'شهرين|shahreen',
};
const UNIT_DAYS = { day: 1, week: 7, month: 30, year: 365, twoWeeks: 14, twoMonths: 60 };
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

// Tried in order on folded text. `before` means one step back from the period already being discussed.
const RULES = [
  [`(?:the )?day before yesterday|اول امبارح|awel embare7`, () => ({ unit: 'day', offset: -2 })],
  [`today|${THE}(?:نهارده|انهارده|naharda|nharda|enaharda)|اليوم ده`, () => ({ unit: 'day', offset: 0 })],
  ['yesterday|امبارح|مبارح|البارح|امس|embare7|imbare7|mbare7|embar7|embareh', () => ({ unit: 'day', offset: -1 })],
  [`(?:(?:in|over|for|during) )?(?:the )?(?:last|past|previous) (${NUMBER}) (days|weeks|months)`, lastDays],
  [`(?:في )?(?:اخر|a5er|akher) (?:(\\d{1,3}) )?(${ALL_UNITS})`, lastDays],
  [`${THE}(\\d{1,3}) (${ALL_UNITS}) (?:${LAST_AFTER})`, lastDays],
  ['(?:the )?(week|month|year) before last', at(-2)],
  ['(?:the )?(day|week|month|year) before(?: that| this| it)?', (word) => ({ unit: unitOf(word), before: true })],
  ['(?:the )?(?:one|period) before(?: that| this| it)?|before that', () => ({ before: true })],
  ['(?:this|current) (week|month|year)', at(0)],
  ['(?:last|past|previous) (week|month|year)', at(-1)],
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
  if (UNREAD.test(message)) return { period: null, rest: message.trim(), unread: true };
  for (const [pattern, read] of RULES) {
    const match = pattern.exec(message);
    if (!match) continue;
    let period = read(...match.slice(1));
    if (period.before) {
      const sameKind = base && (!period.unit || period.unit === base.unit);
      if (!sameKind && !period.unit) continue;
      period = sameKind ? { unit: base.unit, n: base.n, offset: base.offset - 1 } : { unit: period.unit, offset: -2 };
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
  year: [tr('this year so far'), tr('last year'), tr('that year')],
  days: [tr('in the last {n} days'), tr('in the {n} days before'), tr('in those {n} days')],
  range: [tr('in these dates'), tr('in the {n} days before'), tr('in those {n} days')],
};
/** What the period is compared with: [while it is still running, once it is over]. */
const PREVIOUS_NAMES = {
  day: [tr('yesterday'), tr('the day before')],
  week: [tr('the same days last week'), tr('the week before')],
  month: [tr('the same days last month'), tr('the month before')],
  year: [tr('the same days last year'), tr('the year before')],
  days: [tr('the {n} days before'), tr('the {n} days before')],
  range: [tr('the {n} days before'), tr('the {n} days before')],
};

export const periodName = ({ unit, offset, n }, t) => t(NAMES[unit][Math.min(-offset, 2)], { n });
export const previousName = ({ unit, offset, n }, t) => t(PREVIOUS_NAMES[unit][offset === 0 ? 0 : 1], { n });
