/**
 * Nutrition maths for foods and plan items. Values are stored per 100 g.
 */

const NUTRIENT_KEYS = ["kcal", "protein", "carbs", "fat", "fiber", "sugar", "satFat", "sodiumMg"];
const MACRO_KEYS = ["kcal", "protein", "carbs", "fat"];

/** Calories estimated from macros (Atwater 4/4/9). */
function estimateKcal({ protein = 0, carbs = 0, fat = 0 } = {}) {
    return 4 * (Number(protein) || 0) + 4 * (Number(carbs) || 0) + 9 * (Number(fat) || 0);
}

/**
 * Warns when entered calories don't match the macros. This is a warning, not a rejection: high-fibre foods
 * and alcohol legitimately differ. Tolerance: 15% or 20 kcal, whichever is larger.
 */
function checkMacroConsistency(per100g) {
    const kcal = Number(per100g?.kcal);
    const estimated = Math.round(estimateKcal(per100g));
    if (!Number.isFinite(kcal)) return { ok: false, estimatedKcal: estimated, diffPct: null };
    const diff = Math.abs(estimated - kcal);
    const ok = diff <= Math.max(20, 0.15 * kcal);
    return { ok, estimatedKcal: estimated, diffPct: kcal > 0 ? Math.round((diff / kcal) * 100) : null };
}

function round1(value) {
    return Math.round(value * 10) / 10;
}

/** Nutrients for a given weight of a food. Missing values stay null rather than becoming 0. */
function nutrientsForGrams(per100g, grams) {
    const g = Number(grams);
    const out = {};
    for (const key of NUTRIENT_KEYS) {
        const v = per100g?.[key];
        out[key] = v == null || !Number.isFinite(g) ? null : round1((Number(v) * g) / 100);
    }
    return out;
}

/** Sums nutrient objects. A key is null only when every input lacks it. */
function sumNutrients(list) {
    const out = {};
    for (const key of NUTRIENT_KEYS) {
        let total = 0;
        let seen = false;
        for (const n of list || []) {
            if (n?.[key] != null) {
                total += Number(n[key]);
                seen = true;
            }
        }
        out[key] = seen ? round1(total) : null;
    }
    return out;
}

module.exports = {
    NUTRIENT_KEYS,
    MACRO_KEYS,
    estimateKcal,
    checkMacroConsistency,
    nutrientsForGrams,
    sumNutrients,
};
