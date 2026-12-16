/**
 * Turns a typed request (English, Egyptian Arabic or Franco-Arabic) into a catalog entry.
 * Pure text scoring: no network, no model.
 */

export const fold = (text) => String(text || '')
  .toLowerCase()
  .replace(/[\u0660-\u0669]/g, (digit) => digit.charCodeAt(0) - 0x0660) // Arabic digits
  .normalize('NFKD') // splits hamza and tashkeel off their letter, so they can be dropped
  .replace(/[̀-ًͯ-ٰٟـ]/g, '')
  .replace(/ٱ/g, 'ا')
  .replace(/ى/g, 'ي')
  .replace(/ة/g, 'ه')
  .replace(/[^a-z0-9ء-ي]+/g, ' ')
  .trim();

function stem(word) {
  if (!/^[a-z]+$/.test(word)) return word.replace(/^(?:وال|بال|لل|ال)(?=.{3})/, '');
  return word
    .replace(/ies$/, 'y')
    .replace(/([^s])s$/, '$1')
    .replace(/^(.{3,})(?:ing|ed)$/, '$1')
    .replace(/^(.{3,})e$/, '$1');
}

// A no-show is one word: "no" alone would find "no plan". "How old are you" is not about the members.
const wordSet = (text) => new Set(fold(text).replace(/\bno shows?\b/g, 'noshow').replace(/\bold are you\b/g, 'oldyou').split(' ').filter(Boolean).map(stem));

const FILLER = wordSet(`
  much many i need to want would like a an the how do does can could you me in on of for please is are it this that with and
  where what which show open go get find see page screen help take hi hello hey
  tell know have has had pls plz kindly right
  all not at was were be been so he she they them his her their we us our if but just now about
  عايز عايزه عاوز عاوزه محتاج محتاجه ازاي اعمل اعرف ممكن في من علي الي لو سمحت فين اروح افتح وريني انا ده دي هو صفحه
  كل كان بس عشان علشان انه ان يعني دلوقتي
  ezay ezzay ezai a3mel a3ml 3ayez 3ayz 3ayza 3awez 3awz 3awza me7tag fein fen feen mn fi 3ala el al
  momken ana kol 3ashan bas aro7 arou7 afta7 wareni law sama7t
`);

/** Words found all over the app. Alone they never prove what the person meant. */
const GENERIC = wordSet('gym member forma system app user new add create عضو اعضاء جيم سيستم جديد 3odw a3da2 gdeed');

export function tokens(text) {
  return [...wordSet(text)].filter((word) => !FILLER.has(word));
}

// Guide keywords are loose ("refund" sits on three guides), so titles and written phrases outrank them.
const KEYWORD_WEIGHT = 0.7;
const GUESS_SCORE = 0.25;
const MIN_SCORE = 0.45;
const SURE_SCORE = 0.6;
const TIE = 0.85;

/** entries: [{ id, phrases: string[], keywords?: string[] }] */
export function buildIndex(entries) {
  const docs = entries.map((entry) => ({
    id: entry.id,
    phrases: [
      ...entry.phrases.map((text) => ({ words: tokens(text), weight: 1 })),
      ...(entry.keywords || []).map((text) => ({ words: tokens(text), weight: KEYWORD_WEIGHT })),
    ].filter((phrase) => phrase.words.length > 0),
  }));
  const counts = new Map();
  for (const doc of docs) {
    for (const word of new Set(doc.phrases.flatMap((phrase) => phrase.words))) {
      counts.set(word, (counts.get(word) || 0) + 1);
    }
  }
  return { docs, counts, rarity: (word) => Math.log(1 + docs.length / (counts.get(word) || 0.5)) };
}

/** Edit distance, counting two swapped letters as one mistake. */
function distance(a, b) {
  const rows = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j += 1) rows[0][j] = j;
  for (let i = 1; i <= a.length; i += 1) {
    for (let j = 1; j <= b.length; j += 1) {
      rows[i][j] = Math.min(rows[i - 1][j] + 1, rows[i][j - 1] + 1, rows[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) rows[i][j] = Math.min(rows[i][j], rows[i - 2][j - 2] + 1);
    }
  }
  return rows[a.length][b.length];
}

/** Swaps a misspelled word for the closest one the bot knows. */
function correct(index, word) {
  if (word.length < 4 || word === 'profit' || index.counts.has(word) || FILLER.has(word)) return word; // profit is not a typo of profile
  let best = word;
  let allowed = word.length >= 7 ? 2 : 1;
  for (const known of [...index.counts.keys(), ...FILLER]) {
    if (known[0] !== word[0] || known.length < 3 || Math.abs(known.length - word.length) > allowed) continue;
    const mistakes = distance(word, known);
    if (mistakes <= allowed) {
      best = known;
      allowed = mistakes - 1;
    }
  }
  return best;
}

/**
 * Every entry that plausibly fits, best first: [{ id, score }].
 * `guess` ignores words the bot has never seen, so a long sentence still finds its closest entries.
 */
export function rank(index, query, guess = false) {
  const asked = [...new Set([...wordSet(query)].map((word) => correct(index, word)))]
    .filter((word) => !FILLER.has(word) && (!guess || index.counts.has(word)));
  if (!asked.length) return [];
  // "creatine" is not "create": a word this common proves nothing when it is only a guess at a typo.
  const typed = wordSet(query);
  if (asked.every((word) => GENERIC.has(word) && !typed.has(word))) return [];
  const total = (words) => words.reduce((sum, word) => sum + index.rarity(word), 0);
  const askedTotal = total(asked);
  return index.docs
    .map((doc) => {
      let score = 0;
      for (const { words, weight } of doc.phrases) {
        const shared = asked.filter((word) => words.includes(word));
        // "delete the gym" shares only "gym" with a guide: that is not an answer.
        if (!guess && shared.length < asked.length && shared.every((word) => GENERIC.has(word))) continue;
        score = Math.max(score, (weight * 2 * total(shared)) / (askedTotal + total(words)));
      }
      return { id: doc.id, score };
    })
    .filter((row) => row.score >= (guess ? GUESS_SCORE : MIN_SCORE))
    .sort((a, b) => b.score - a.score);
}

const QUESTION = wordSet('who which what why when مين ايه ليه امتي كام عدد meen eh leh emta kam 3adad number total');

/** Words of the message that no single phrase of the entry accounts for: "per rep" in "discounts per rep". */
export function leftover(index, id, query) {
  const asked = [...new Set([...wordSet(query)].map((word) => correct(index, word)))].filter((word) => !FILLER.has(word) && !QUESTION.has(word));
  const { phrases } = index.docs.find((doc) => doc.id === id);
  return Math.min(asked.length, ...phrases.map(({ words }) => asked.filter((word) => !words.includes(word)).length));
}

/**
 * One of:
 *   { type: 'answer', id }     a clear winner the person may open
 *   { type: 'choices', ids, unsure }   not sure: one to three candidates to ask about. unsure: they only share a word or two
 *   { type: 'denied', id }     understood, but not available to this person
 *   { type: 'none' }
 */
export function resolve(index, query, isAllowed) {
  const rows = rank(index, query);
  const open = rows.filter((row) => isAllowed(row.id));
  const top = open[0];
  const blocked = rows.find((row) => !isAllowed(row.id));
  if (blocked && blocked.score >= SURE_SCORE && (!top || top.score < blocked.score * TIE)) {
    return { type: 'denied', id: blocked.id };
  }
  if (!top) {
    const guesses = rank(index, query, true).filter((row) => isAllowed(row.id));
    const ids = guesses.filter((row) => row.score >= guesses[0].score * TIE).slice(0, 3).map((row) => row.id);
    return ids.length ? { type: 'choices', ids, unsure: true } : { type: 'none' };
  }
  const tied = open.filter((row) => row.score >= top.score * TIE);
  if (top.score >= SURE_SCORE && tied.length === 1) return { type: 'answer', id: top.id };
  return { type: 'choices', ids: open.slice(0, 3).map((row) => row.id) };
}
