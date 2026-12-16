/**
 * Short messages that only make sense after a data answer: "and last month?", "without the shop", "reset".
 * Returns null when the message is a question of its own.
 */
import { DEFAULT_PARTS } from './answers.js';
import { tokens } from './match.js';
import { parseAhead, parsePeriod } from './period.js';

// Longest wording first: "vendors share of the shop" is not the shop, and "gym drop ins" is not every drop-in.
const PART_WORDS = [
  ['vendors', '(?:the )?(?:vendors?|suppliers?)(?: s)?(?: share)?(?: of the shop)?|(?:نصيب |حصه )?(?:ال)?(?:موردين|مورد)|(?:naseeb |7esset )?(?:el )?(?:mowaredeen|mowarideen|vendors)'],
  ['gymDropIns', 'gym drop ?ins?|day pass(?:es)?|(?:ال)?(?:دروب ان|زيارات) (?:ال)?جيم|drop ?ins? el gym'],
  ['classDropIns', 'class drop ?ins?|(?:ال)?(?:دروب ان|زيارات) (?:ال)?(?:كلاسات|كلاس|حصص|حصه)|drop ?ins? el class(?:es)?'],
  ['gymDropIns,classDropIns', 'drop ?ins?|(?:ال)?دروب ان'],
  ['pt', 'pt(?: packs?| sales)?|personal training|private(?: sessions?)?|(?:ال)?(?:برايفت|بي تي|تدريب الشخصي)|(?:el )?private'],
  ['packages', 'packages?|memberships?|subscriptions?|(?:ال)?(?:باقات|باقه|اشتراكات|باكدجات)|(?:el )?(?:ba2at|eshterakat|packages)'],
  ['shop', '(?:bar and )?shop(?: s)?(?: sales| share)?|bar|store|retail|(?:ال)?(?:محل|متجر|بار)|(?:el )?(?:ma7al|bar|shop)'],
];
const OP_WORDS = [
  ['reset', 'reset|اعاده تعيين|start over|count everything|everything|(?:رجع |احسب )?كل حاجه|من الاول|(?:raga3 )?kol 7aga'],
  ['remove', 'remove|without|exclude|excluding|minus|take (?:out|off|away)|leave out|subtract|deduct|except|not|من غير|بدون|شيل|اشيل|ماعدا|ناقص|اطرح|استبعد|mn 8er|men 8er|men 8eir|bedon|sheel|sheil'],
  ['add', 'add|include|including|with|plus|put back|ضيف|اضف|زود|مع|رجع|deef|zawed|ma3|raga3'],
  ['only', 'only|just|فقط|بس|bas'],
];
const UNTRACKED = / و?(?:ال|el )?(?:rent|salar(?:y|ies)|wages|payroll|expenses?|costs?|bills?|electricity|tax(?:es)?|profit|ايجار|مرتبات|رواتب|مصاريف|كهربا|كهرباء|ضرايب|ضرائب|ارباح|egar|morattabat|masareef|kahraba)(?= )/g;
// Words that join a follow-up to the last answer and carry no question of their own.
const JOINERS = new Set(tokens('and then also again so far ok same و طيب طب كمان برضه w tab tayeb kaman'));
const COST_WORDS = new Set([...JOINERS, ...tokens('gym جيم much pay paid net after كام صافي ندفع بندفع kam')]);

const marks = (words, sign) => words.map(([name, source]) => [new RegExp(` و?(?:${source})(?= )`, 'g'), ` ${sign}${name}`]);
const MARKS = [...marks(PART_WORDS, '@'), ...marks(OP_WORDS, '#')];

const mark = (text) => MARKS.reduce((message, [pattern, name]) => message.replace(pattern, name), ` ${text} `);

/** "And the rent?", "minus salaries", "gym profit": only costs, with nothing else asked. */
export function asksForCosts(text) {
  const message = ` ${text} `;
  const left = message.replace(UNTRACKED, '');
  return left !== message && tokens(mark(left).replace(/[@#]\S+/g, '')).every((word) => COST_WORDS.has(word));
}

/** Walks "remove @shop add @vendors" in order. Null when it changes nothing or holds other words. */
function changeParts(text, parts) {
  const words = mark(text).trim().split(' ').filter(Boolean);
  const other = words.filter((word) => !/^[@#]/.test(word)).join(' ');
  if (tokens(other).some((word) => !JOINERS.has(word))) return null;
  const named = words.filter((word) => word[0] === '@').flatMap((word) => word.slice(1).split(','));
  if (!named.length) return words.includes('#reset') ? DEFAULT_PARTS : null;
  return applyParts(words, parts);
}

/** The parts a full question names: "how much did we make without the shop", "shop revenue". Null when it names none. */
export function partsAsked(text) {
  const words = mark(text).trim().split(' ');
  return applyParts(words.some((word) => word[0] === '#') ? words : ['#only', ...words], DEFAULT_PARTS);
}

function applyParts(words, parts) {
  const named = words.filter((word) => word[0] === '@').flatMap((word) => word.slice(1).split(','));
  if (!named.length) return null;
  if (words.includes('#only')) return named;
  let op = null;
  let next = [...parts];
  for (const word of words) {
    if (word[0] === '#') op = word.slice(1);
    if (word[0] !== '@') continue;
    const these = word.slice(1).split(',');
    if (op === 'remove') next = next.filter((part) => !these.includes(part));
    else if (op) next = [...new Set([...next, ...these])];
  }
  // "Add a package" while packages are counted is about something else.
  return next.length === parts.length && next.every((part) => parts.includes(part)) ? null : next;
}

const onlyJoiners = (text) => tokens(text).every((word) => JOINERS.has(word));

/**
 * last: { id, query }, the answer being discussed. One of:
 *   { period?, ahead?, parts? }  ask the same again with these changes
 *   { untracked: true }          costs Forma does not record
 */
export function followUp(text, last) {
  const { period, rest } = parsePeriod(text, last.query.period);
  if (last.id === 'data.expiring') {
    const ahead = parseAhead(text);
    if (ahead.days && onlyJoiners(ahead.rest)) return { ahead: ahead.days };
  }
  if (last.id === 'data.revenue') {
    if (asksForCosts(rest)) return { untracked: true };
    const parts = changeParts(rest, last.query.parts || DEFAULT_PARTS);
    if (parts) return { parts, ...(period && { period }) };
  }
  return period && onlyJoiners(rest) ? { period } : null;
}
