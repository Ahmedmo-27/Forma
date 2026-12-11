/**
 * Search text for foods (coaching nutrition plans).
 *
 * Arabic is normalised so spelling variants match: أ إ آ ٱ → ا, ة → ه, ى → ي, ؤ → و, ئ → ي.
 * Diacritics (tashkeel) and tatweel are removed, and Arabic-Indic digits become Western digits.
 * Latin text is lowercased and accents are stripped.
 *
 * Each food stores `searchTokens`: the unique normalised words of its names, aliases and brand. A query
 * matches when every query word is a prefix of some token, so "فرا" finds "فراخ" and "chick bre" finds
 * "Chicken, broilers…, breast". An anchored regex on an indexed array can use the index.
 */

const TASHKEEL = /[ؐ-ًؚ-ٰٟۖ-ۭ]/g;
const TATWEEL = /ـ/g;
const ARABIC_INDIC_DIGITS = /[٠-٩۰-۹]/g;

function normalizeSearchText(value) {
    return String(value ?? "")
        .normalize("NFKD")
        .replace(/[̀-ͯ]/g, "") // Latin accents (é → e) once decomposed
        .normalize("NFC")
        .replace(TASHKEEL, "")
        .replace(TATWEEL, "")
        .replace(/[أإآٱ]/g, "ا")
        .replace(/ة/g, "ه")
        .replace(/ى/g, "ي")
        .replace(/ؤ/g, "و")
        .replace(/ئ/g, "ي")
        .replace(ARABIC_INDIC_DIGITS, (d) => String(d.charCodeAt(0) & 0xf))
        .toLowerCase()
        .replace(/[^\p{L}\p{N}%]+/gu, " ")
        .trim();
}

function tokenize(value) {
    const text = normalizeSearchText(value);
    return text ? text.split(" ") : [];
}

/** Unique tokens for a food document or plain object. Words of one letter are dropped; they only add noise. */
function buildFoodSearchTokens(food) {
    const parts = [
        food?.name?.en,
        food?.name?.ar,
        food?.brand,
        ...(food?.aliases?.ar || []),
        ...(food?.aliases?.en || []),
    ];
    const tokens = new Set();
    for (const part of parts) {
        for (const token of tokenize(part)) {
            if (token.length > 1) tokens.add(token);
        }
    }
    return [...tokens];
}

function escapeRegex(value) {
    return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Mongo filter for a free-text food query, or null when the query has no searchable words.
 * At most 6 words are used so a pasted paragraph can't build a huge query.
 */
function foodSearchFilter(query) {
    const words = tokenize(query).filter((w) => w.length > 0).slice(0, 6);
    if (!words.length) return null;
    return { $and: words.map((w) => ({ searchTokens: { $regex: `^${escapeRegex(w)}` } })) };
}

module.exports = {
    normalizeSearchText,
    tokenize,
    buildFoodSearchTokens,
    foodSearchFilter,
};
