/**
 * Questions about one person: "when does Ahmed's membership end", "M105", "احمد حسن عليه فلوس".
 * "When did Ahmed last train" is about their training instead (TRAINING in coaching.js).
 * The name is read here, in the browser, so it is never sent to the AI model.
 */
import { tr } from '../i18n/translate.js';
import { canSeeRoute } from '../lib/canSeeRoute.js';
import { TRAINING } from './coaching.js';
import { asksForCosts } from './followUp.js';
import { HISTORY } from './history.js';
import { fold, tokens } from './match.js';
import { parsePeriod } from './period.js';

// ── Reading the question ─────────────────────────────────────────────────────

const any = (words) => new RegExp(`(?:^| )(?:${words.trim().replace(/\s*\n\s*/g, '|')})(?= |$)`);

/** What the card answers: status, end date, sessions left, money owed, last visit. */
const ASKED = any(`
  status|active(?= *$)|expired?|expires|expiring|ends?(?= *$| on )|end date|ending|ended|valid(?= *$)|left(?= *$| for | on )|remaining|owes?|owing|due(?= *$)|balance (?:of|for)|debt|unpaid
  came|come|coming|visit|visited|attend|attended|last (?:seen|check in|visit)|checked in
  فاضل\\S*|باقي\\S*|(?:ب|ه|بت|هت)?يخلص|[بهت]+خلص|خلص|خلصت|(?:ب|ه)?ينتهي|[بهت]+نتهي|انتهي|انتهت|منتهي|ساري|شغال|نشط|حاله
  عليه|عليها|فلوس|مديون|مديونه|مستحق|اخر (?:مره|زياره)|جه|جت|حضر|حضرت|تفاصيل|بيانات
  fadel\\S*|ba2i\\S*|(?:bey|by|hay|hey|bet|het|hat)5las|5eles|5elis|5elset|sha8al|shaghal|7ala|7alet|3aleh|3aleih|3aleha|3aliha|felos|flos|floos|a5er mara|geh|gah|gat|7adar|7adaret
`);
/** Words about someone's training, and the ways of asking that mean one person: "protein weight loss" does not. */
const TRAINS = any(`
  workouts?|training|train|trained|progress|progressing|inbody|weight|weigh|weighs|lose|lost|losing|gain|gained
  تمرين|تمرينه|تمرينها|[اي]تمرن|اتمرنت|بيتمرن|بتتمرن|وزن|وزنه|وزنها|خس|خست|زاد|زادت|تقدم|تقدمه|تقدمها|انبودي
  tamreen|tamreeno|tamrenha|etmaran|etmarran|etmarnet|byetmaran|btetmaran|wazn|wazno|waznaha|5as|5ass|5aset|zad|zadet|ta2adom|ta2adomo
`);
const TRAINS_ONE = any(`
  last (?:workout|training|trained|train)|(?:did|has) (?:\\S+ ){1,4}(?:train|trained|progress|progressed|lose|lost|gain|gained)|how (?:is|s) (?:\\S+ ){1,4}progressing
  (?:progress|weight|inbody) of|how much does (?:\\S+ ){1,4}weigh
  اخر تمرين\\S*|[اي]تمرن|اتمرنت|بيتمرن|بتتمرن|خس|خست|(?:وزن|وزنه|وزنها) (?:\\S+ ){0,4}(?:كام|زاد)|(?:زاد|زادت) كام|تقدم\\S*|انبودي
  a5er tamreen\\S*|etmaran|etmarran|etmarnet|byetmaran|btetmaran|5as|5ass|5aset|(?:wazn|wazno|waznaha) (?:\\S+ ){0,4}kam|ta2adom\\S*|inbody (?:\\S+ ){0,3}kam
`);
/** "Training sessions left" is on the membership card. */
const BOUGHT = any('sessions?|membership|subscription|package|حصه|حصص|جلسه|جلسات|باقه|باقته|باقتها|اشتراك|اشتراكه|اشتراكها|7essa|7esa|7esas|eshterak|eshterako|eshterakha');
/** A birthday is asked about one person in these ways. "Birthday party ideas" is not. */
const BORN_WORDS = any('birthday|birthdate|old|age|born|عيد|ميلاد|ميلاده|ميلادها|عمره|عمرها|سنه|سن|3eed|milad|milado|miladha|3omro|3omraha');
const BORN = any(`
  how old (?:is|s)|birthday of|when (?:is|s|was) (?:\\S+ ){1,5}(?:birthday|born)
  عيد ميلاد(?:ه|ها)? (?:\\S+ ){0,4}(?:امتي|يوم كام)|(?:عمره|عمرها) (?:كام|قد ايه)|(?:عنده|عندها) كام سنه
  3eed milad(?:o|ha)? (?:\\S+ ){0,4}emta|(?:3omro|3omraha) (?:kam|2ad eh)|(?:3ando|3andaha) kam sana
`);
const PAYS = any('pay|pays|paid|payments?|invoices?|receipts?|دفع|دفعت|دفعات|مدفوعات|مدفوعاته|مدفوعاتها|فواتير|فواتيره|فواتيرها|dafa3|dafa3et|madfo3at|fawateer');
/** Ways of asking what one person paid: "cash payments" is not. */
const PAYS_ONE = any(`
  (?:did|has|have|does) (?:\\S+ ){1,4}(?:pay|paid)|(?:payments?|payment history|invoices?|receipts?) (?:of|for|from)|(?:he|she) paid|(?:his|her) (?:payments?|payment history|invoices?|receipts?)
  دفع|دفعت|مدفوعات\\S*|فواتير\\S*|dafa3|dafa3et|madfo3at|fawateer
`);
const WE = any('we|us|i|gym|احنا|انا|e7na|ana');
/** How often one person came. */
const TIMES = any('how many times|how often|كام مره|عدد مرات|kam mara');
const VISITS_ONE = any('(?:visits|visit history|attendance|check ins) of|(?:his|her) (?:visits|visit history|attendance|check ins)|زيارات\\S*|zyarat');
const VISIT = any('came|come|coming|visit|visited|attend|attended|checked in|جه|جت|حضر|حضرت|geh|gah|gat|7adar|7adaret');
const OWES = any('فلوس|مديون|مديونه|مستحق|كام');
/** Only a name may follow these: "find Ahmed", but not "find a slogan for Ahmed". */
const FIND = /^(?:please )?(?:find|look up|lookup|look for|search|search for|who is|who s|profile of|details of|دور علي|ابحث عن|dawar 3ala) /;
const CUE = any('member|guest|id|عضو|العضو|عضوه|كود|3odw|3odwa');
/** About many people, or something to do rather than to look up. */
const OTHER = any(`
  who(?! is | s )|which|whose|everyone|everybody|anyone|anybody|people|members|guests|clients|memberships|subscriptions|packages|per|by|each|how (?:do|can|to|should)
  add|extend|cancel|change|send|give|message|whatsapp|call|remind|write|draft|delete|remove|update|edit|freeze|unfreeze|renew|book|sell|refund|transfer|assign|block|unblock|make|create|suggest
  اعضاء|الاعضاء|الناس|اشتراكات|الاشتراكات|العملاء|باقات|الباقات|لكل|ازاي|ضيف|اكتب|ابعت|جدد|جمد|الغي|مدد|اتصل|كلم|غير|امسح|زود|رساله|احجز|حول|اعمل
  ezay|ezzay|a3da2|el nas|ekteb|eb3at|gaded|gamed|el8y|raga3|a3mel
`);
const COUNTS = any('how (?:much|many)|كام|عدد|kam|3adad');
const HIM = any('he|she|his|her|him|hers|هو|هي|عليه|عليها|اشتراكه|اشتراكها|باقته|باقتها|له|لها|فاضله|فاضلها|فاضلو|باقيله|باقيلها|تمرينه|تمرينها|وزنه|وزنها|تقدمه|تقدمها|عمره|عمرها|ميلاده|ميلادها|3omro|3omraha|milado|miladha|tamreeno|tamrenha|wazno|waznaha|ta2adomo|howa|heya|3aleh|3aleih|3aleha|eshterako|eshterakha|fadello|fadelha');
/** Words around a name that are not part of it. */
const NOISE = new Set(fold(`
  s who what when until till long time times does did do has is member membership memberships guest client customer subscription package session sessions pt class classes credit credits
  money any anything something still yet last day date check checkin checked seen named called name id number no for to look up search find profile details of info whats much many how or ever there
  اشتراك اشتراكه اشتراكها الاشتراك باقه باقته باقتها الباقه عضو العضو عضوه عضويه عضويته عضويتها حصص حصه الحصص جلسات جلسه سيشن برايفت كام ايه هل مين امتي له لها عنده عندها اخر مره زياره
  تاريخ اسمه اسمها يوم بتاع بتاعه بتاعها بتاعت لسه عن دور ابحث كود رقم ضيف هات هاتلي قد هو هي ولا طب طيب
  history often visits attendance ins مرات زيارات زياراته زياراتها زياره mara zyarat he she his her
  eshterak eshterako eshterakha el 3odw 3odwa 3odweya 7esas 7essa 7esa fadello emta emtaa kam eh meen law a5er mara zyara beta3 beta3t bta3 bta3t lesa lessa rakam esm dawar 3ala howa heya tab tayeb w wala le li and about
`).split(' '));
const TYPO = /^(?:me?m+b\w*ship|subs?cri\w+|ses+ions?)$/; // "membrship"
const NOT_NAMES = any('\\w+ing|best|busy|late|here|available|free|online|absent|new|next|better|good|cheap|responsible|in charge|there|inactive|you|me|men|women|man|woman|beginners?|kids|weather|الجو');
const INSIDE_NAMES = new Set(['el', 'al', 'ال', 'abd', 'abu', 'abo', 'ابو', 'عبد', 'bin', 'ben', 'بن']);

/** Common names that are also common words: Aya is "what" and Ali is "on" once spelling is evened out. */
const AYA = /^[آأا]ية$/;
const ALI = 'علي';

const isNoise = (word) => NOISE.has(word) || TYPO.test(word) || !tokens(word).length || ASKED.test(word) || PAYS.test(word) || TRAINS.test(word) || BORN_WORDS.test(word);

/**
 * { field, term, training, show, period } of the person a message is about, or null when it is about something else.
 * isWord(word): true for words of the app itself, which are never read as names.
 * last: { person, found } when the previous answer was about a person.
 * show: 'payments' or 'visits' when their history is asked about, for these dates if any. unread: dates this bot cannot read.
 * training: true when their workouts or progress are asked about, or still are after "what about Sara".
 */
export function personIn(text, { isWord, last = null }) {
  const message = fold(text);
  if (OTHER.test(message)) return null;
  const words = text.split(/\s+/)
    .map((raw) => raw.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '').replace(/['’]s$/i, ''))
    .map((raw) => ({ raw, word: fold(raw) }))
    .filter(({ word }) => word);
  const possessive = /\p{L}['’]s(?= )/u.test(text);
  const owned = possessive && any('membership|subscription|package|sessions?').test(message);
  const born = BORN.test(message) || (possessive && any('birthday|birthdate|age').test(message));
  const trains = TRAINS.test(message) && (TRAINS_ONE.test(message) || !(ASKED.test(message) || BOUGHT.test(message)));
  const trainsOne = trains && (possessive || TRAINS_ONE.test(message));
  const counting = !trains && ((TIMES.test(message) && VISIT.test(message)) || VISITS_ONE.test(message) || (possessive && any('visits|visit history|attendance|check ins').test(message)));
  const paying = !counting && (PAYS_ONE.test(message) || (possessive && PAYS.test(message)));
  if (paying && (WE.test(message) || asksForCosts(message))) return null;
  const { period, unread, rest } = parsePeriod(text, last?.person.period);
  const history = (counting && 'visits') || (paying && 'payments') || (last?.person.show && !ASKED.test(message) && !trains && !born && last.person.show);
  const undated = new Set(rest.split(' '));
  const about = (person) => (history ? { ...person, show: history, period: period || (counting || paying ? null : last.person.period), ...(unread && { unread }) } : training(person));
  const training = (person) => (trains || (last?.person.training && !ASKED.test(message)) ? { ...person, training: true } : person);

  const digits = text.replace(/[٠-٩]/g, (digit) => digit.charCodeAt(0) - 0x0660);
  const phone = digits.match(/\+?\d(?:[\s-]?\d){9,14}/)?.[0];
  if (phone) {
    const others = fold(digits.replace(phone, ' ')).split(' ').filter(Boolean);
    return others.every(isNoise) ? about({ field: 'phone', term: phone.replace(/[\s-]/g, '') }) : null;
  }
  const id = words.find(({ word }) => /^[ms]\d{1,7}$/.test(word))
    || ((CUE.test(message) || (last && words.length === 1)) && words.find(({ word }) => /^\d{1,7}$/.test(word)));
  if (id) return words.every((other) => other === id || isNoise(other.word) || (history && period && !undated.has(other.word))) ? about({ field: 'id', term: id.word.toUpperCase() }) : null;

  // "And last month?" after someone's payments or visits.
  if (last?.found && last.person.show && period && rest.split(' ').every((word) => !word || isNoise(word)) && !ASKED.test(rest)) return { ...last.person, period };
  if ((period || unread) && !VISIT.test(message) && !trainsOne && !history) return null;
  // "How many came" is about everyone.
  if (COUNTS.test(message) && VISIT.test(message) && !counting) return null;

  const isName = ({ raw, word }, index) => {
    if (AYA.test(raw)) return true;
    if (word !== ALI) return !isNoise(word) && !(period && !undated.has(word));
    const next = words[index + 1];
    return words[index - 1]?.word !== 'دور' && !(OWES.test(message) && next && !isNoise(next.word));
  };
  const at = words.map((word, index) => (isName(word, index) ? index : -1)).filter((index) => index >= 0);
  if (!at.length) return last?.found && (ASKED.test(message) || trains || born || counting || paying) && HIM.test(message) ? about({ field: last.person.field, term: last.person.term }) : null;

  const name = words.slice(at[0], at.at(-1) + 1);
  const whole = name.every(({ word }, index) => at.includes(at[0] + index) || INSIDE_NAMES.has(word));
  const term = name.map(({ raw }) => raw).join(' ');
  if (!whole || name.length > 5 || term.length < (/[a-z]/i.test(term) ? 3 : 2) || /\d/.test(term.replace(/[a-z0-9]*[a-z][a-z0-9]*/gi, ''))) return null;
  if (name.some(({ raw, word }) => word !== ALI && !AYA.test(raw) && isWord(word)) || NOT_NAMES.test(fold(term))) return null;
  const found = FIND.test(`${message} `) && at.at(-1) === words.length - 1;
  const goesOn = last && words.length <= 5 && (!last.found || /^(?:and |what about |how about |و|طب |طيب |w |tab |tayeb )/.test(message));
  const called = CUE.test(message) && name.length <= 3 && !/(?:^| )[a-z]/.test(term) && at.at(-1) === words.length - 1; // "member Ahmed", not "member engagement"
  return ASKED.test(message) || owned || born || trainsOne || counting || paying || found || goesOn || called ? about({ field: 'name', term }) : null;
}

// ── Finding the person ───────────────────────────────────────────────────────

const SHOWN = 5;
const WIDE = 50; // the most the quick search returns

const holds = (name, words) => words.every((word) => fold(name).includes(word));

/** Names are stored as typed: "أحمد" or "احمد", "Ahmed Ali" or "Ahmed Mohamed Ali". */
async function byName(search, term) {
  const exact = await search(term);
  // One "احمد" must not hide every "أحمد".
  if (exact.count > SHOWN || (exact.count && !/\p{Script=Arabic}/u.test(term))) return exact;
  const words = fold(term).split(' ');
  const bare = [words[0].replace(/^[لوب](?=.{3})/, ''), ...words.slice(1)]; // "لاحمد" is "to Ahmed"
  // The longest piece without a letter people spell two ways.
  const [piece] = bare.flatMap((word) => word.split(/[اويهء]/)).sort((a, b) => b.length - a.length);
  if (piece.length < 2) return exact;
  // shortcut: only the 50 newest people sharing that piece are compared. Fold names on the server if big gyms miss someone.
  const { members } = await search(piece, undefined, WIDE);
  const spelled = members.filter(({ name }) => fold(name).includes(fold(term)));
  const same = exact.count || spelled.length
    ? [...new Map([...exact.members, ...spelled].map((member) => [member._id, member])).values()]
    : members.filter(({ name }) => holds(name, words) || holds(name, bare));
  return { members: same, count: same.length };
}

/** A bare number is a member ID first and a system ID second, as at the front desk. */
async function byId(search, term) {
  const { members } = await search(term, 'id');
  const number = Number(term.replace(/\D/g, ''));
  const has = (key) => members.filter((member) => member[key] === number);
  const asMember = term[0] === 'S' ? [] : has('memberId');
  const same = asMember.length || term[0] === 'M' ? asMember : has('systemId');
  return { members: same, count: same.length };
}

const idOf = ({ memberId, systemId }) => (memberId ? `M${memberId}` : `S${systemId}`);

// ── What the card says ───────────────────────────────────────────────────────

const refunded = (sub) => Boolean(sub.refunded || sub.cancelled || sub.subscriptionStatus === 'cancelled' || Number(sub.refundAmount) > 0);
const left = (total, used) => ({ left: Math.max(0, (Number(total) || 0) - (Number(used) || 0)), total: Number(total) || 0 });

function packageFacts(sub, now) {
  const terms = sub.packageSnapshot || sub.package || {};
  const classes = terms.opensAllSessions || terms.opensSessionIds?.length || terms.opensCategoryIds?.length;
  return {
    name: terms.name || '',
    starts: new Date(sub.startDate) > now ? sub.startDate : null,
    ends: sub.endDate,
    over: new Date(sub.endDate) <= now,
    usedUp: sub.subscriptionStatus === 'completed',
    visits: terms.accessType === 'sessions' ? left(terms.sessionLimit, sub.sessionsUsed) : null,
    // No limit means every class is included.
    classes: classes && !terms.opensAllSessions && Number(terms.sessionCredits) >= 1 ? left(terms.sessionCredits, sub.sessionCreditsUsed) : null,
  };
}

/** Follows the Packages tab of the profile (pages/member/tabs/PackagesTab.jsx), so the bot and the page agree. */
export function factsOf({ member, checkIns = [], ptSessions = [], stats = {} }, hasFeature, now = new Date()) {
  const open = (member.subscriptions || []).filter((sub) => sub?.startDate && sub.endDate && !refunded(sub));
  const running = open.filter((sub) => new Date(sub.endDate) > now && sub.subscriptionStatus !== 'completed');
  const shown = running.length ? running : open.slice(-1);
  const pt = left(member.PT_sessions, member.used_PT_sessions);
  const ptEnd = member.PT_sessions_expDate;
  // Open-gym drop-ins are logged as "other" (dropInController.js). Class drop-ins are check-ins.
  const dropIns = (member.userlog || []).filter(({ type, text }) => type === 'other' && text?.startsWith('Open gym drop-in'));
  const visits = [checkIns[0], ptSessions[0], ...dropIns].filter(Boolean).map((log) => log.createdAt);
  return {
    name: member.name,
    id: idOf(member),
    route: `/members/${member.systemId ?? member._id}`,
    status: member.status || 'guest',
    blocked: Boolean(member.isBlocked),
    born: member.birthdate || null,
    packages: hasFeature('packages') ? shown.map((sub) => packageFacts(sub, now)) : null,
    pt: hasFeature('pt_tracking') && pt.total > 0 ? { ...pt, ends: ptEnd || null, over: Boolean(ptEnd) && new Date(ptEnd) < new Date(new Date(now).setHours(0, 0, 0, 0)) } : null,
    owes: hasFeature('packages')
      ? open.filter(({ paymentPlan: plan, subscriptionStatus }) => subscriptionStatus !== 'completed' && ['deposit', 'installments'].includes(plan?.mode) && !['settled', 'waived', 'cancelled'].includes(plan.status))
        .reduce((sum, { paymentPlan }) => sum + (Number(paymentPlan.balanceDue) || 0), 0)
      : null,
    lastVisit: hasFeature('checkin') ? visits.sort((a, b) => new Date(b) - new Date(a))[0] || null : undefined,
    // The profile sends only the latest records, so an older visit is known by its count alone.
    visited: (stats.totalCheckIns || 0) + (stats.totalPTSessions || 0) > 0,
  };
}

const STATUS = { active: tr('Active'), frozen: tr('Frozen'), expired: tr('Expired'), guest: tr('Guest') };
const FULL = { day: 'numeric', month: 'short', year: 'numeric' };

function visitRows({ lastVisit, visited }, { t, day, moment, today }) {
  if (lastVisit === undefined) return [];
  let value = visited ? t(tr('A long time ago')) : t(tr('None recorded'));
  if (lastVisit) value = String(lastVisit).slice(0, 4) === today.slice(0, 4) ? moment(lastVisit) : day(lastVisit, FULL);
  return [{ label: t(tr('Last visit')), value }];
}

function factRows(person, f) {
  const { t, num, day, money } = f;
  const statusOf = t(STATUS[person.status] || person.status);
  const ended = (ends, over) => t(over ? tr('Ended {date}') : tr('Ends {date}'), { date: day(ends, FULL) });
  const sessions = ({ left: n, total }) => t(tr('{left} of {total} sessions left'), { left: num(n), total: num(total) });
  const rows = [{ label: t(tr('Status')), value: person.blocked ? `${statusOf}${t(', ')}${t(tr('Blocked'))}` : statusOf }];
  for (const pack of person.packages || []) {
    rows.push({
      label: pack.name || t(tr('Package')),
      value: pack.usedUp ? t(tr('All sessions used')) : ended(pack.ends, pack.over),
      detail: [
        pack.starts && t(tr('Starts {date}'), { date: day(pack.starts, FULL) }),
        pack.visits && !pack.usedUp && sessions(pack.visits),
        pack.classes && !pack.usedUp && t(tr('{left} of {total} classes left'), { left: num(pack.classes.left), total: num(pack.classes.total) }),
      ].filter(Boolean).join(t(', ')),
    });
  }
  if (person.packages && !person.packages.length) rows.push({ label: t(tr('Package')), value: t(tr('None')) });
  if (person.pt) rows.push({ label: t(tr('PT sessions')), value: sessions(person.pt), detail: person.pt.ends ? ended(person.pt.ends, person.pt.over) : '' });
  if (person.owes != null) rows.push({ label: t(tr('Still to pay')), value: person.owes ? money(person.owes) : t(tr('Nothing')) });
  // Saved at midnight UTC, so it is read in UTC.
  if (person.born) rows.push({ label: t(tr('Birthdate')), value: day(person.born, { ...FULL, timeZone: 'UTC' }) });
  return [...rows, ...visitRows(person, f)];
}

/** Like CUSTOM, this is never matched by its title: catalog.ask() picks it when personIn() finds someone. */
export const PERSON = {
  id: 'data.person',
  title: tr('Member lookup'),
  route: ['/members', '/sales/members', '/coach/members'],
  // GET /members/:id, the profile page. The API still has the last word.
  allowed: ({ user, hasFeature }) => canSeeRoute(user, hasFeature, '/members/any'),
  async fetch(api, { person: { field, term, training, show }, period }, { hasFeature }) {
    const search = async (text, searchField, limit) => {
      const { data } = await api.searchMembersQuick(text, { field: searchField, limit });
      return { members: data.members || [], count: data.count || 0 };
    };
    const { members, count } = await { id: byId, name: byName, phone: (find, text) => find(text, 'phone') }[field](search, term);
    if (count !== 1) return { count, people: members.slice(0, SHOWN).map((member) => ({ name: member.name, id: idOf(member), status: member.status })) };
    // The database id, because a bare number can be two people.
    const [{ data }, trained] = await Promise.all([api.getMemberProfile(members[0]._id, { skipGlobalError: true }), training ? TRAINING.fetch(api, members[0]) : null]);
    return { count, person: { ...factsOf(data, hasFeature), training: trained, history: show ? HISTORY[show].of(data, period) : null } };
  },
  reply({ count, people, person }, query, f) {
    const { t, num } = f;
    const { term, show } = query.person;
    if (person?.history) return { ...HISTORY[show].reply(person.history, person, query, f), route: `${person.route}?tab=${HISTORY[show].tab}` };
    if (person?.training) {
      const card = TRAINING.reply(person.training, person.name, f);
      // Someone who comes without ticking the app has a visit and no workout.
      return card.rows ? { ...card, text: `${person.name} (${person.id})`, route: `${person.route}?tab=plans`, rows: [...card.rows, ...visitRows(person, f)] } : card;
    }
    if (person) return { text: `${person.name} (${person.id})`, rows: factRows(person, f), route: person.route };
    if (!count) return { text: t(tr('I found no one for “{term}”. Try the full name, the member ID (like M105) or the phone number.'), { term }) };
    return {
      text: t(tr('{count} people match “{term}”. Which one?'), { count: num(count), term }),
      rows: people.map(({ name, id, status }) => ({ label: name, value: id, detail: t(STATUS[status] || status) })),
      notes: [count > people.length && t(tr('Showing {n} of {total}.'), { n: num(people.length), total: num(count) })],
      chips: people.map(({ id }) => id),
    };
  },
};
