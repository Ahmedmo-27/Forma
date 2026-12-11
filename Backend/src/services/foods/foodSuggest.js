const ReferenceFood = require("../../models/ReferenceFood");
const CustomFood = require("../../models/CustomFood");
const { normalizeSearchText, tokenize } = require("../../utils/foodSearchText");

/**
 * Spelling help for food search: "Did you mean …?" and auto-correction when a search finds nothing.
 *
 * The vocabulary is every word in the food names, aliases and brands (the stored `searchTokens`), with how many
 * foods use it. Reference foods are the same for every gym, so their vocabulary is cached per process; the gym's
 * own foods are read per request (a gym has at most a few hundred).
 */

const CACHE_MS = 10 * 60 * 1000;
const MAX_CUSTOM = 2000;
let referenceCache = null;

/** Optimal string alignment distance (Levenshtein plus swapping two neighbouring letters), stopping above `max`. */
function editDistance(a, b, max = 3) {
    if (a === b) return 0;
    if (Math.abs(a.length - b.length) > max) return max + 1;
    const rows = [];
    for (let i = 0; i <= a.length; i += 1) rows.push([i]);
    for (let j = 1; j <= b.length; j += 1) rows[0][j] = j;
    for (let i = 1; i <= a.length; i += 1) {
        let rowMin = Infinity;
        for (let j = 1; j <= b.length; j += 1) {
            const cost = a[i - 1] === b[j - 1] ? 0 : 1;
            let d = Math.min(rows[i - 1][j] + 1, rows[i][j - 1] + 1, rows[i - 1][j - 1] + cost);
            if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d = Math.min(d, rows[i - 2][j - 2] + 1);
            rows[i][j] = d;
            if (d < rowMin) rowMin = d;
        }
        if (rowMin > max) return max + 1;
    }
    return rows[a.length][b.length];
}

async function referenceVocabulary(now = Date.now()) {
    if (referenceCache && now - referenceCache.at < CACHE_MS) return referenceCache.counts;
    const rows = await ReferenceFood.aggregate([
        { $match: { archived: false } },
        { $unwind: "$searchTokens" },
        { $group: { _id: "$searchTokens", n: { $sum: 1 } } },
    ]);
    const counts = new Map(rows.map((r) => [r._id, r.n]));
    referenceCache = { at: now, counts };
    return counts;
}

/** Reference words plus this gym's own (call inside the request's tenant context). */
async function vocabulary() {
    const [reference, custom] = await Promise.all([
        referenceVocabulary(),
        CustomFood.find({ archived: false }).select("searchTokens").limit(MAX_CUSTOM).lean(),
    ]);
    if (!custom.length) return reference;
    const counts = new Map(reference);
    for (const food of custom) for (const t of food.searchTokens || []) counts.set(t, (counts.get(t) || 0) + 1);
    return counts;
}

/**
 * The closest known word to `word`, or `word` itself when some food word already starts with it, or null when
 * nothing is close enough. Short words get one typo, longer ones two. A typo in what the coach has typed so far
 * also counts ("chikc" → "chicken"), but a whole-word match wins a tie.
 */
function correctWord(word, counts) {
    for (const token of counts.keys()) if (token.startsWith(word)) return word;
    if (word.length < 3) return null;
    const max = word.length <= 4 ? 1 : 2;
    let best = null;
    for (const [token, n] of counts) {
        if (token.length < 2) continue;
        const whole = editDistance(word, token, max);
        const prefix = token.length > word.length ? editDistance(word, token.slice(0, word.length), max) + 0.5 : Infinity;
        const d = Math.min(whole, prefix);
        if (d > max) continue;
        if (!best || d < best.d || (d === best.d && n > best.n)) best = { token, d, n };
    }
    return best ? best.token : null;
}

/**
 * @returns {Promise<string|null>} the query with misspelt words replaced (normalised form), or null when every word
 *   is fine or no word could be corrected.
 */
async function suggestQuery(query, counts = null) {
    const words = tokenize(query).slice(0, 6);
    if (!words.length) return null;
    const vocab = counts || (await vocabulary());
    let changed = false;
    const out = words.map((w) => {
        const fixed = correctWord(w, vocab);
        if (fixed && fixed !== w) changed = true;
        return fixed || w;
    });
    return changed ? out.join(" ") : null;
}

/**
 * Shows a normalised suggestion the way the foods spell it ("فراوله" → "فراولة"), using the names of the foods it
 * found. Words with no match in those names are left as they are.
 */
function displayForm(normalized, foods) {
    const words = [];
    for (const food of foods) {
        for (const name of [food.name?.ar, food.name?.en, ...(food.aliases?.ar || []), ...(food.aliases?.en || [])]) {
            for (const w of String(name || "").split(/[\s,()/-]+/)) if (w) words.push(w);
        }
    }
    return normalized.split(" ").map((token) => {
        const exact = words.find((w) => normalizeSearchText(w) === token);
        return exact || token;
    }).join(" ");
}

function resetVocabularyCache() {
    referenceCache = null;
}

module.exports = { editDistance, correctWord, suggestQuery, vocabulary, displayForm, resetVocabularyCache };
