/**
 * Pure nutrition maths for the nutrition plan builder (docs/COACHING_PLANS_PLAN.md §3.4 and §5 C3).
 *
 *   - suggestTargets: energy and macro targets from body data (BMR → TDEE → goal offset → macros).
 *   - itemNutrients: one plan item's nutrients from its per-100 g snapshot and grams.
 *   - computePlanTotals: totals per meal and per day type, compared with the targets.
 *
 * No database access here, so every rule is unit tested (tests/nutritionMath.test.js).
 * The frontend mirrors the totals and status rules in src/lib/nutritionPlan.js for live editing.
 */

const ACTIVITY_FACTORS = {
    sedentary: 1.2, //   desk job, no training
    light: 1.375, //     1–3 sessions a week
    moderate: 1.55, //   3–5 sessions a week
    active: 1.725, //    6–7 sessions a week
    very_active: 1.9, // hard training plus a physical job
};

/** Energy offset from maintenance by goal, as a fraction of TDEE. */
const GOAL_ENERGY_OFFSET = {
    fat_loss: -0.2,
    hypertrophy: 0.1,
    strength: 0.05,
    endurance: 0.05,
    general: 0,
    mobility: 0,
};

/** Protein in g per kg of body weight (per kg of lean mass × 1.25 when body fat is known and high). */
const PROTEIN_G_PER_KG = {
    fat_loss: 2.2,
    hypertrophy: 2.0,
    strength: 1.8,
    endurance: 1.6,
    general: 1.6,
    mobility: 1.4,
};

/** Share of calories from fat by goal. */
const FAT_PCT = {
    fat_loss: 0.25,
    hypertrophy: 0.25,
    strength: 0.28,
    endurance: 0.25,
    general: 0.3,
    mobility: 0.3,
};

const MIN_FAT_G_PER_KG = 0.6;
const FIBER_G_PER_1000_KCAL = 14;
const WATER_ML_PER_KG = 35;
const MIN_KCAL = { male: 1500, female: 1200, unknown: 1200 };
const NUTRIENTS = ["kcal", "proteinG", "carbsG", "fatG", "fiberG"];

const round = (v) => Math.round(v);
const round1 = (v) => Math.round(v * 10) / 10;
const num = (v) => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));

/** Mifflin–St Jeor. Sex unknown → the mean of the male and female constants. */
function mifflinStJeor({ weightKg, heightCm, age, sex }) {
    const constant = sex === "male" ? 5 : sex === "female" ? -161 : -78;
    return 10 * weightKg + 6.25 * heightCm - 5 * age + constant;
}

/** Katch–McArdle, from lean body mass. */
function katchMcArdle({ weightKg, bodyFatPct }) {
    const leanKg = weightKg * (1 - bodyFatPct / 100);
    return 370 + 21.6 * leanKg;
}

/** Calories from macros (Atwater 4/4/9). */
function kcalFromMacros({ proteinG = 0, carbsG = 0, fatG = 0 } = {}) {
    return 4 * (num(proteinG) || 0) + 4 * (num(carbsG) || 0) + 9 * (num(fatG) || 0);
}

/** Grams from kcal and a percentage split ({ proteinPct, carbsPct, fatPct } adding up to 100). */
function macrosFromSplit(kcal, { proteinPct = 0, carbsPct = 0, fatPct = 0 } = {}) {
    const k = num(kcal) || 0;
    return {
        proteinG: round((k * proteinPct) / 100 / 4),
        carbsG: round((k * carbsPct) / 100 / 4),
        fatG: round((k * fatPct) / 100 / 9),
    };
}

/** Percentage split of calories from grams. Null when there are no calories. */
function splitFromMacros({ proteinG = 0, carbsG = 0, fatG = 0 } = {}) {
    const total = kcalFromMacros({ proteinG, carbsG, fatG });
    if (!total) return null;
    return {
        proteinPct: round((4 * (num(proteinG) || 0) * 100) / total),
        carbsPct: round((4 * (num(carbsG) || 0) * 100) / total),
        fatPct: round((9 * (num(fatG) || 0) * 100) / total),
    };
}

/**
 * Suggested daily targets. The coach always confirms them.
 *
 * BMR, in order of preference:
 *   1. a measured BMR (InBody `bmrKcal`),
 *   2. Katch–McArdle when body fat % is known,
 *   3. Mifflin–St Jeor (needs height and age).
 * TDEE = BMR × activity factor, then the goal offset. Protein by goal per kg (lean-mass based when body fat is
 * above 25% for men / 32% for women, so it isn't inflated for heavy members); fat as a share of calories with a
 * floor of 0.6 g/kg; carbs take what is left. Fiber 14 g per 1000 kcal, water 35 ml/kg (+0.5 L when active).
 *
 * @returns {{ ok: true, bmr, bmrMethod, tdee, activityFactor, goalOffsetPct, targets } | { ok: false, missing: string[] }}
 */
function suggestTargets(input = {}) {
    const weightKg = num(input.weightKg);
    const heightCm = num(input.heightCm);
    const age = num(input.age);
    const bodyFatPct = num(input.bodyFatPct);
    const bmrKcal = num(input.bmrKcal);
    const sex = input.sex === "male" || input.sex === "female" ? input.sex : "unknown";
    const activity = ACTIVITY_FACTORS[input.activity] ? input.activity : "moderate";
    const goal = GOAL_ENERGY_OFFSET[input.goal] !== undefined ? input.goal : "general";

    if (!weightKg || weightKg <= 0) return { ok: false, missing: ["weightKg"] };

    let bmr;
    let bmrMethod;
    if (bmrKcal && bmrKcal > 0) {
        bmr = bmrKcal;
        bmrMethod = "measured";
    } else if (bodyFatPct != null && bodyFatPct > 0 && bodyFatPct < 80) {
        bmr = katchMcArdle({ weightKg, bodyFatPct });
        bmrMethod = "katch_mcardle";
    } else {
        const missing = [];
        if (!heightCm) missing.push("heightCm");
        if (!age) missing.push("age");
        if (missing.length) return { ok: false, missing };
        bmr = mifflinStJeor({ weightKg, heightCm, age, sex });
        bmrMethod = "mifflin_st_jeor";
    }

    const activityFactor = ACTIVITY_FACTORS[activity];
    const tdee = bmr * activityFactor;
    const offset = GOAL_ENERGY_OFFSET[goal];
    const kcal = Math.max(MIN_KCAL[sex], round(tdee * (1 + offset)));

    const highFat = bodyFatPct != null && bodyFatPct > (sex === "female" ? 32 : 25);
    const proteinBasisKg = highFat ? weightKg * (1 - bodyFatPct / 100) * 1.25 : weightKg;
    let proteinG = round(PROTEIN_G_PER_KG[goal] * proteinBasisKg);
    let fatG = round(Math.max((kcal * FAT_PCT[goal]) / 9, MIN_FAT_G_PER_KG * weightKg));
    // Never let protein and fat alone exceed the energy budget: trim fat to its floor, then protein.
    if (4 * proteinG + 9 * fatG > kcal) {
        fatG = round(MIN_FAT_G_PER_KG * weightKg);
        if (4 * proteinG + 9 * fatG > kcal) proteinG = Math.max(0, round((kcal - 9 * fatG) / 4));
    }
    const carbsG = Math.max(0, round((kcal - 4 * proteinG - 9 * fatG) / 4));
    const fiberG = round((kcal / 1000) * FIBER_G_PER_1000_KCAL);
    const waterL = round1((weightKg * WATER_ML_PER_KG) / 1000 + (activityFactor >= ACTIVITY_FACTORS.active ? 0.5 : 0));

    return {
        ok: true,
        bmr: round(bmr),
        bmrMethod,
        tdee: round(tdee),
        activity,
        activityFactor,
        goal,
        goalOffsetPct: round(offset * 100),
        targets: { kcal, proteinG, carbsG, fatG, fiberG, waterL },
    };
}

/** Age in whole years on `now`. */
function ageFromBirthdate(birthdate, now = new Date()) {
    if (!birthdate) return null;
    const b = new Date(birthdate);
    if (Number.isNaN(b.getTime())) return null;
    let age = now.getFullYear() - b.getFullYear();
    const m = now.getMonth() - b.getMonth();
    if (m < 0 || (m === 0 && now.getDate() < b.getDate())) age -= 1;
    return age > 0 && age < 120 ? age : null;
}

/** Height (cm) from weight and BMI, when an InBody printout has both but no height. */
function heightFromBmi(weightKg, bmi) {
    const w = num(weightKg);
    const b = num(bmi);
    if (!w || !b) return null;
    return round(Math.sqrt(w / b) * 100);
}

/**
 * Nutrients for `grams` of a food from its per-100 g snapshot (ReferenceFood/CustomFood field names:
 * kcal, protein, carbs, fat, fiber). kcal rounds to whole numbers, grams of macros to 0.1.
 */
function itemNutrients(per100g, grams) {
    const g = num(grams) || 0;
    const at = (key) => (num(per100g?.[key]) || 0) * g / 100;
    return {
        kcal: round(at("kcal")),
        proteinG: round1(at("protein")),
        carbsG: round1(at("carbs")),
        fatG: round1(at("fat")),
        fiberG: round1(at("fiber")),
    };
}

function emptyTotals() {
    return { kcal: 0, proteinG: 0, carbsG: 0, fatG: 0, fiberG: 0 };
}

function addInto(total, item) {
    for (const k of NUTRIENTS) total[k] += num(item?.[k]) || 0;
    return total;
}

function roundTotals(total) {
    return { kcal: round(total.kcal), proteinG: round1(total.proteinG), carbsG: round1(total.carbsG), fatG: round1(total.fatG), fiberG: round1(total.fiberG) };
}

/**
 * "on" inside ±tolerance, "near" within twice the tolerance, "off" beyond it. Null when there is no target.
 */
function targetStatus(actual, target, tolerancePct = 5) {
    const t = num(target);
    if (!t) return null;
    const diffPct = ((num(actual) || 0) - t) / t * 100;
    const tol = num(tolerancePct) ?? 5;
    const abs = Math.abs(diffPct);
    return { diffPct: round1(diffPct), status: abs <= tol ? "on" : abs <= tol * 2 ? "near" : "off" };
}

/** The targets a day type uses: its own values where set, otherwise the plan's. */
function effectiveTargets(planTargets = {}, dayTargets = null) {
    const out = {};
    for (const k of [...NUTRIENTS, "waterL"]) {
        const own = num(dayTargets?.[k]);
        out[k] = own != null ? own : num(planTargets?.[k]);
    }
    return out;
}

/**
 * Totals for plan content (a draft or published copy): per meal, per day type, and each day type against its
 * targets. Only the main item counts — alternatives are swaps, not extra food.
 */
function computePlanTotals(content) {
    if (!content) return null;
    const tolerancePct = num(content.tolerancePct) ?? 5;
    return {
        tolerancePct,
        dayTypes: (content.dayTypes || []).map((dt) => {
            const day = emptyTotals();
            const meals = (dt.meals || []).map((meal) => {
                const total = emptyTotals();
                for (const item of meal.items || []) addInto(total, item);
                addInto(day, total);
                return { id: meal._id ? String(meal._id) : null, name: meal.name, totals: roundTotals(total) };
            });
            const totals = roundTotals(day);
            const targets = effectiveTargets(content.targets, dt.targets);
            const vsTargets = {};
            for (const k of NUTRIENTS) vsTargets[k] = targetStatus(totals[k], targets[k], tolerancePct);
            const offTargets = NUTRIENTS.filter((k) => vsTargets[k] && vsTargets[k].status !== "on");
            return { key: dt.key, name: dt.name, meals, totals, targets, vsTargets, onTarget: offTargets.length === 0, offTargets };
        }),
    };
}

module.exports = {
    ACTIVITY_FACTORS,
    GOAL_ENERGY_OFFSET,
    PROTEIN_G_PER_KG,
    FAT_PCT,
    NUTRIENTS,
    mifflinStJeor,
    katchMcArdle,
    kcalFromMacros,
    macrosFromSplit,
    splitFromMacros,
    suggestTargets,
    ageFromBirthdate,
    heightFromBmi,
    itemNutrients,
    targetStatus,
    effectiveTargets,
    computePlanTotals,
};
