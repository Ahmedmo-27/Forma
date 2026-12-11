import { describe, it, expect } from "vitest";
import { createRequire } from "module";

const requireCjs = createRequire(import.meta.url);
const m = requireCjs("../services/coaching/nutritionMath");

describe("BMR formulas", () => {
    it("Mifflin–St Jeor for men, women and unknown sex", () => {
        expect(m.mifflinStJeor({ weightKg: 80, heightCm: 180, age: 30, sex: "male" })).toBe(1780);
        expect(m.mifflinStJeor({ weightKg: 60, heightCm: 165, age: 25, sex: "female" })).toBeCloseTo(1345.25);
        // unknown: halfway between the two constants (+5 / -161)
        expect(m.mifflinStJeor({ weightKg: 80, heightCm: 180, age: 30 })).toBe(1780 - 83);
    });

    it("Katch–McArdle from lean mass", () => {
        expect(m.katchMcArdle({ weightKg: 80, bodyFatPct: 20 })).toBeCloseTo(1752.4);
    });
});

describe("suggestTargets", () => {
    const man = { weightKg: 80, heightCm: 180, age: 30, sex: "male" };

    it("maintenance for a moderately active man: Mifflin → TDEE → macros", () => {
        const s = m.suggestTargets({ ...man, activity: "moderate", goal: "general" });
        expect(s).toMatchObject({ ok: true, bmr: 1780, bmrMethod: "mifflin_st_jeor", tdee: 2759, goalOffsetPct: 0 });
        expect(s.targets).toEqual({ kcal: 2759, proteinG: 128, fatG: 92, carbsG: 355, fiberG: 39, waterL: 2.8 });
        // macros add back up to the calories (rounding only)
        expect(Math.abs(m.kcalFromMacros(s.targets) - s.targets.kcal)).toBeLessThanOrEqual(4);
    });

    it("fat loss: 20% deficit and more protein", () => {
        const s = m.suggestTargets({ ...man, activity: "moderate", goal: "fat_loss" });
        expect(s.targets.kcal).toBe(2207);
        expect(s.targets.proteinG).toBe(176);
        expect(s.targets.fatG).toBe(61);
        expect(s.targets.carbsG).toBe(239);
    });

    it("hypertrophy: surplus over maintenance", () => {
        const s = m.suggestTargets({ ...man, activity: "moderate", goal: "hypertrophy" });
        expect(s.targets.kcal).toBe(Math.round(2759 * 1.1));
        expect(s.targets.proteinG).toBe(160);
    });

    it("activity factors scale TDEE and add water for active members", () => {
        const sed = m.suggestTargets({ ...man, activity: "sedentary" });
        const act = m.suggestTargets({ ...man, activity: "very_active" });
        expect(sed.tdee).toBe(Math.round(1780 * 1.2));
        expect(act.tdee).toBe(Math.round(1780 * 1.9));
        expect(act.targets.waterL).toBe(3.3);
    });

    it("uses Katch–McArdle when body fat is known, and a measured BMR above both", () => {
        expect(m.suggestTargets({ weightKg: 80, bodyFatPct: 20, activity: "sedentary" })).toMatchObject({ bmrMethod: "katch_mcardle", bmr: 1752 });
        expect(m.suggestTargets({ ...man, bodyFatPct: 20, bmrKcal: 1700 })).toMatchObject({ bmrMethod: "measured", bmr: 1700 });
    });

    it("bases protein on lean mass for a high body fat", () => {
        const s = m.suggestTargets({ weightKg: 120, bodyFatPct: 40, sex: "male", activity: "light", goal: "fat_loss" });
        // lean 72 kg × 1.25 = 90 kg basis × 2.2
        expect(s.targets.proteinG).toBe(198);
    });

    it("reports what is missing instead of guessing", () => {
        expect(m.suggestTargets({})).toEqual({ ok: false, missing: ["weightKg"] });
        expect(m.suggestTargets({ weightKg: 70 })).toEqual({ ok: false, missing: ["heightCm", "age"] });
    });

    it("never goes under the calorie floor, and protein + fat never exceed the calories", () => {
        const s = m.suggestTargets({ weightKg: 45, heightCm: 150, age: 70, sex: "female", activity: "sedentary", goal: "fat_loss" });
        expect(s.targets.kcal).toBe(1200);
        expect(4 * s.targets.proteinG + 9 * s.targets.fatG).toBeLessThanOrEqual(1200);
        expect(s.targets.carbsG).toBeGreaterThanOrEqual(0);
    });

    it("falls back to moderate / general for unknown activity and goal", () => {
        expect(m.suggestTargets({ ...man, activity: "couch", goal: "??" })).toMatchObject({ activity: "moderate", goal: "general" });
    });
});

describe("macro helpers", () => {
    it("converts between grams and a percentage split", () => {
        expect(m.kcalFromMacros({ proteinG: 100, carbsG: 200, fatG: 50 })).toBe(1650);
        expect(m.macrosFromSplit(2000, { proteinPct: 30, carbsPct: 40, fatPct: 30 })).toEqual({ proteinG: 150, carbsG: 200, fatG: 67 });
        expect(m.splitFromMacros({ proteinG: 150, carbsG: 200, fatG: 67 })).toEqual({ proteinPct: 30, carbsPct: 40, fatPct: 30 });
        expect(m.splitFromMacros({})).toBeNull();
    });

    it("age from birthdate and height from BMI", () => {
        const now = new Date(2026, 11, 10);
        expect(m.ageFromBirthdate(new Date(1996, 11, 11), now)).toBe(29);
        expect(m.ageFromBirthdate(new Date(1996, 11, 10), now)).toBe(30);
        expect(m.ageFromBirthdate(null)).toBeNull();
        expect(m.heightFromBmi(80, 24.7)).toBe(180);
    });
});

describe("item nutrients and plan totals", () => {
    const rice = { kcal: 130, protein: 2.7, carbs: 28, fat: 0.3, fiber: 0.4 };
    const chicken = { kcal: 165, protein: 31, carbs: 0, fat: 3.6, fiber: null };

    it("scales per-100 g values to grams", () => {
        expect(m.itemNutrients(rice, 150)).toEqual({ kcal: 195, proteinG: 4.1, carbsG: 42, fatG: 0.5, fiberG: 0.6 });
        expect(m.itemNutrients(chicken, 0)).toEqual({ kcal: 0, proteinG: 0, carbsG: 0, fatG: 0, fiberG: 0 });
    });

    it("status: on inside tolerance, near within twice, off beyond", () => {
        expect(m.targetStatus(2050, 2000, 5)).toEqual({ diffPct: 2.5, status: "on" });
        expect(m.targetStatus(1850, 2000, 5)).toEqual({ diffPct: -7.5, status: "near" });
        expect(m.targetStatus(2400, 2000, 5)).toEqual({ diffPct: 20, status: "off" });
        expect(m.targetStatus(100, null, 5)).toBeNull();
    });

    it("totals per meal and day type, ignores alternatives, uses day-type target overrides", () => {
        const item = (per100g, grams, alternatives = []) => ({ ...m.itemNutrients(per100g, grams), alternatives });
        const content = {
            tolerancePct: 10,
            targets: { kcal: 600, proteinG: 50, carbsG: 50, fatG: 10, fiberG: null },
            dayTypes: [
                {
                    key: "training", name: "Training",
                    meals: [
                        { name: "Lunch", items: [item(rice, 200, [item(chicken, 500)]), item(chicken, 200)] },
                        { name: "Snack", items: [] },
                    ],
                },
                { key: "rest", name: "Rest", targets: { kcal: 300 }, meals: [{ name: "Lunch", items: [item(chicken, 200)] }] },
            ],
        };
        const t = m.computePlanTotals(content);
        const training = t.dayTypes[0];
        expect(training.meals[0].totals.kcal).toBe(260 + 330);
        expect(training.meals[1].totals.kcal).toBe(0);
        expect(training.totals.kcal).toBe(590);
        expect(training.vsTargets.kcal.status).toBe("on");
        expect(training.vsTargets.fiberG).toBeNull();
        expect(training.offTargets).toContain("fatG"); // 8.2 g vs 10 g
        const rest = t.dayTypes[1];
        expect(rest.targets.kcal).toBe(300);
        expect(rest.targets.proteinG).toBe(50);
        expect(rest.vsTargets.kcal).toEqual({ diffPct: 10, status: "on" });
        expect(m.computePlanTotals(null)).toBeNull();
    });
});
