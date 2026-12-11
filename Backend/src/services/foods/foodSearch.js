const ReferenceFood = require("../../models/ReferenceFood");
const CustomFood = require("../../models/CustomFood");
const { normalizeSearchText, tokenize, foodSearchFilter } = require("../../utils/foodSearchText");
const { checkMacroConsistency } = require("../../utils/foodNutrition");
const { suggestQuery, displayForm } = require("./foodSuggest");

/**
 * Food search for nutrition plans: the platform reference foods plus this gym's custom foods, merged and
 * ranked.
 *
 * Ranking, best first:
 *   100  a name equals the query            ("كشري" → Koshari)
 *    85  a name starts with the query
 *    70  every query word starts a word of a name
 *    60  an alias equals the query
 *    50  an alias starts with the query
 *    40  anything else that matched (other aliases, brand)
 * Small bonuses break ties: the gym's own foods +3, USDA and recipe foods +2 (reference data), and shorter
 * names first. So "كشري" ranks the dish above tea, which only has "شاي كشري" as an alias.
 */

const CANDIDATES_PER_SOURCE = 150;
const MAX_LIMIT = 50;
const MAX_PAGE = 100;
// Fewer strict results than this and the search also tries to help with the spelling.
const FEW_RESULTS = 3;
const SOURCE_BONUS = { usda: 2, recipe: 2, off: 0, edamam: 0, custom: 3 };

function nameVariants(food) {
    return [food.name?.ar, food.name?.en].filter(Boolean).map(normalizeSearchText);
}

function aliasVariants(food) {
    return [...(food.aliases?.ar || []), ...(food.aliases?.en || [])].map(normalizeSearchText);
}

function scoreFood(food, query) {
    const q = normalizeSearchText(query);
    const words = tokenize(query);
    const names = nameVariants(food);
    const aliases = aliasVariants(food);
    let score = 40;
    if (names.some((n) => n === q)) score = 100;
    else if (names.some((n) => n.startsWith(q))) score = 85;
    else if (names.some((n) => {
        const tokens = n.split(" ");
        return words.every((w) => tokens.some((t) => t.startsWith(w)));
    })) score = 70;
    else if (aliases.some((a) => a === q)) score = 60;
    else if (aliases.some((a) => a.startsWith(q))) score = 50;
    const source = food.sourceRef?.source || "custom";
    const nameLength = Math.min(...names.map((n) => n.length), 200);
    return score + (SOURCE_BONUS[source] || 0) - nameLength / 1000;
}

/** API shape shared by search results and detail views. `kind` tells plan items which collection it's in. */
function serializeFood(food, kind, { detail = false } = {}) {
    const isCustom = kind === "custom";
    const out = {
        id: String(food._id),
        kind,
        name: { en: food.name?.en || null, ar: food.name?.ar || null },
        brand: food.brand || null,
        category: food.category,
        source: isCustom ? "custom" : food.sourceRef.source,
        verified: isCustom ? false : Boolean(food.verified),
        reviewStatus: isCustom ? null : food.review?.status || "needs_review",
        per100g: food.per100g,
        servings: (food.servings || []).map((s) => ({ label: { en: s.label?.en || null, ar: s.label?.ar || null }, grams: s.grams })),
        archived: Boolean(food.archived),
    };
    if (detail) {
        out.aliases = { en: food.aliases?.en || [], ar: food.aliases?.ar || [] };
        out.macroCheck = checkMacroConsistency(food.per100g);
        if (isCustom) {
            out.sourceNote = food.sourceNote || null;
            out.createdBy = food.createdBy ? String(food.createdBy._id || food.createdBy) : null;
            out.createdByName = food.createdBy?.name || null;
            out.createdAt = food.createdAt;
            out.updatedAt = food.updatedAt;
        } else {
            out.sourceUrl = food.sourceRef?.url || null;
            out.imageUrl = food.imageUrl || null;
            out.recipe = food.recipe || null;
            // Open Food Facts data is ODbL: the UI must show this wherever the food appears.
            out.attribution = food.sourceRef.source === "off" ? "Food data from Open Food Facts (ODbL)" : null;
        }
    }
    return out;
}

/** Fetches both sources for a Mongo text filter, scores with `scoreOf` and returns one page plus the total. */
async function rankedSearch({ textFilter, category, source, offset, max, scoreOf }) {
    const base = { archived: false, ...(textFilter || {}), ...(category ? { category } : {}) };
    const wantCustom = !source || source === "custom";
    const wantReference = !source || source !== "custom";
    const refFilter = { ...base, ...(source && source !== "custom" ? { "sourceRef.source": source } : {}) };
    const fields = "name aliases brand category sourceRef verified review per100g servings archived";

    // shortcut: ranking runs over the first `cap` rows of each source, so very deep pages of a broad search are only roughly ordered; fine for a few thousand foods, move scoring into the DB if the catalog grows far beyond that.
    const cap = Math.max(CANDIDATES_PER_SOURCE, offset + max);
    const [reference, custom] = await Promise.all([
        wantReference ? ReferenceFood.find(refFilter).select(fields).limit(cap).lean() : [],
        wantCustom ? CustomFood.find(base).select(fields).limit(cap).lean() : [],
    ]);

    const ranked = [
        ...reference.map((f) => ({ food: f, kind: "reference" })),
        ...custom.map((f) => ({ food: f, kind: "custom" })),
    ].map((r) => ({
        ...r,
        score: scoreOf(r.food),
        sortName: (r.food.name?.ar || r.food.name?.en || "").toLowerCase(),
    }));
    ranked.sort((a, b) => b.score - a.score || a.sortName.localeCompare(b.sortName, "ar"));

    const [refTotal, customTotal] = await Promise.all([
        reference.length < cap ? reference.length : ReferenceFood.countDocuments(refFilter),
        custom.length < cap ? custom.length : CustomFood.countDocuments(base),
    ]);
    return { page: ranked.slice(offset, offset + max), total: refTotal + customTotal };
}

/** Foods where any query word appears anywhere in a word ("لبن" finds "باللبن"), most words matched first. */
function looseFilter(words) {
    return { $or: words.map((w) => ({ searchTokens: { $regex: escapeRegex(w) } })) };
}

function looseScore(food, words, query) {
    const tokens = tokenize([food.name?.ar, food.name?.en, food.brand, ...(food.aliases?.ar || []), ...(food.aliases?.en || [])].join(" "));
    // Coaches type the main food first ("شوفان باللبن"), so earlier words weigh more; a whole-word match beats a part.
    let points = 0;
    words.forEach((w, i) => {
        const weight = words.length - i;
        if (tokens.includes(w)) points += 3 * weight;
        else if (tokens.some((t) => t.startsWith(w))) points += 2 * weight;
        else if (tokens.some((t) => t.includes(w))) points += weight;
    });
    return points * 100 + scoreFood(food, query) / 10;
}

function escapeRegex(value) {
    return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * @param {object} opts
 * @param {string} [opts.query]     free text in Arabic or English
 * @param {string} [opts.category]  one of FOOD_CATEGORIES
 * @param {string} [opts.source]    usda | recipe | off | custom; omit for all
 * @param {number} [opts.limit]     default 20, max 50
 * @param {number} [opts.page]      1-based, max MAX_PAGE
 * @param {boolean} [opts.suggest]  help with misspellings (default true)
 * Runs inside the request's tenant context, so CustomFood only returns this gym's foods.
 *
 * Besides `foods`, `total` and `page` the result can carry spelling help:
 *   didYouMean         a better spelling to offer ("Did you mean …?") when the search found little
 *   showingResultsFor  the corrected search whose results are shown, because the query as typed found nothing
 *   loose              true when no food matched every word, so foods matching some of the words are shown
 */
async function searchFoods({ query = "", category, source, limit = 20, page = 1, suggest = true } = {}) {
    const max = Math.min(Math.max(Number(limit) || 20, 1), MAX_LIMIT);
    const pageNo = Math.min(Math.max(Math.trunc(Number(page)) || 1, 1), MAX_PAGE);
    const offset = (pageNo - 1) * max;
    const textFilter = foodSearchFilter(query);
    if (!textFilter && !category) return { foods: [], total: 0, page: pageNo };

    const opts = { category, source, offset, max };
    const serialize = (rows) => rows.map((r) => serializeFood(r.food, r.kind));
    const strict = await rankedSearch({ ...opts, textFilter, scoreOf: (f) => (textFilter ? scoreFood(f, query) : 0) });
    const result = { foods: serialize(strict.page), total: strict.total, page: pageNo, didYouMean: null, showingResultsFor: null, loose: false };
    if (!textFilter || !suggest || strict.total >= FEW_RESULTS) return result;

    const corrected = await suggestQuery(query);
    if (strict.total > 0) {
        // A few results: offer the better spelling only when it finds more.
        if (corrected) {
            const better = await rankedSearch({ ...opts, offset: 0, max: 5, textFilter: foodSearchFilter(corrected), scoreOf: (f) => scoreFood(f, corrected) });
            if (better.total > strict.total) result.didYouMean = displayForm(corrected, better.page.map((r) => r.food));
        }
        return result;
    }

    if (corrected) {
        const fixed = await rankedSearch({ ...opts, textFilter: foodSearchFilter(corrected), scoreOf: (f) => scoreFood(f, corrected) });
        if (fixed.total > 0) {
            const shown = displayForm(corrected, fixed.page.map((r) => r.food));
            return { ...result, foods: serialize(fixed.page), total: fixed.total, showingResultsFor: shown };
        }
    }

    // Still nothing: foods that contain any of the words (and their corrections) anywhere.
    // Each typed word, followed by its correction, so the order of what the coach typed is kept.
    const typed = tokenize(query);
    const fixedWords = tokenize(corrected || "");
    const words = [...new Set(typed.flatMap((w, i) => [w, fixedWords[i]]).filter(Boolean))].filter((w) => w.length >= 2).slice(0, 8);
    if (!words.length) return result;
    const loose = await rankedSearch({ ...opts, textFilter: looseFilter(words), scoreOf: (f) => looseScore(f, words, corrected || query) });
    return { ...result, foods: serialize(loose.page), total: loose.total, loose: loose.total > 0 };
}

/** Foods whose name is the same as this one after normalisation, so a coach doesn't add a duplicate. */
async function findSimilarFoods(name, { excludeId } = {}) {
    const results = [];
    for (const n of [name?.ar, name?.en].filter(Boolean)) {
        const { foods } = await searchFoods({ query: n, limit: 5, suggest: false });
        const target = normalizeSearchText(n);
        for (const f of foods) {
            if (excludeId && f.id === String(excludeId)) continue;
            const same = [f.name.ar, f.name.en].filter(Boolean).some((x) => normalizeSearchText(x) === target);
            if (same && !results.some((r) => r.id === f.id)) results.push(f);
        }
    }
    return results.slice(0, 3);
}

module.exports = { searchFoods, findSimilarFoods, serializeFood, scoreFood, MAX_LIMIT };
