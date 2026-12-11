import { describe, it, expect, vi } from "vitest";
import {
    normalizeSearchText,
    buildFoodSearchTokens,
    foodSearchFilter,
} from "../utils/foodSearchText";
import {
    estimateKcal,
    checkMacroConsistency,
    nutrientsForGrams,
    sumNutrients,
} from "../utils/foodNutrition";
import ReferenceFood from "../models/ReferenceFood";
import CustomFood from "../models/CustomFood";
import { coerceCategory } from "../models/foodSchemas";
import { prepareReferenceFood, validateAll, seedFoods, SEED_FILES } from "../scripts/seedFoods";
import fs from "fs";
import path from "path";

const per100g = { kcal: 165, protein: 31, carbs: 0, fat: 3.6 };

/** Validation errors keyed by path ({} when the document is valid). */
async function validationErrors(doc) {
    try {
        await doc.validate();
        return {};
    } catch (err) {
        return err.errors || { _: err };
    }
}

describe("food search text", () => {
    it("folds Arabic letter variants, diacritics and tatweel", () => {
        expect(normalizeSearchText("أرز")).toBe(normalizeSearchText("ارز"));
        expect(normalizeSearchText("إسكندراني")).toBe("اسكندراني");
        expect(normalizeSearchText("طعمية")).toBe(normalizeSearchText("طعميه"));
        expect(normalizeSearchText("مستشفى")).toBe("مستشفي");
        expect(normalizeSearchText("فُولٌ")).toBe("فول");
        expect(normalizeSearchText("كـــشري")).toBe("كشري");
    });

    it("converts Arabic-Indic digits and lowercases Latin text without accents", () => {
        expect(normalizeSearchText("لبن ٣٪")).toBe("لبن 3");
        expect(normalizeSearchText("Crème Brûlée")).toBe("creme brulee");
        expect(normalizeSearchText("Beef, ground, 90% lean")).toBe("beef ground 90% lean");
    });

    it("builds unique tokens from names, aliases and brand", () => {
        const tokens = buildFoodSearchTokens({
            name: { en: "Chicken breast, raw", ar: "صدور فراخ (نيئة)" },
            aliases: { ar: ["صدر فراخ", "فيليه فراخ"], en: [] },
            brand: "Juhayna",
        });
        expect(tokens).toEqual(expect.arrayContaining(["chicken", "breast", "raw", "صدور", "فراخ", "نييه", "صدر", "فيليه", "juhayna"]));
        expect(new Set(tokens).size).toBe(tokens.length);
    });

    it("turns a query into anchored prefix matches, one per word, capped at 6", () => {
        expect(foodSearchFilter("  ")).toBeNull();
        expect(foodSearchFilter("فرا صد")).toEqual({
            $and: [{ searchTokens: { $regex: "^فرا" } }, { searchTokens: { $regex: "^صد" } }],
        });
        expect(foodSearchFilter("a b c d e f g h").$and).toHaveLength(6);
        // Regex characters in a query are escaped, not interpreted.
        expect(foodSearchFilter("1.5%")).toEqual({
            $and: [{ searchTokens: { $regex: "^1" } }, { searchTokens: { $regex: "^5%" } }],
        });
    });
});

describe("food nutrition maths", () => {
    it("estimates calories with 4/4/9 and flags inconsistent labels", () => {
        expect(estimateKcal(per100g)).toBeCloseTo(156.4, 1);
        expect(checkMacroConsistency(per100g).ok).toBe(true);
        const bad = checkMacroConsistency({ kcal: 50, protein: 30, carbs: 10, fat: 10 });
        expect(bad.ok).toBe(false);
        expect(bad.estimatedKcal).toBe(250);
    });

    it("scales per-100 g values to a weight and keeps unknown values null", () => {
        expect(nutrientsForGrams({ ...per100g, fiber: null }, 150)).toMatchObject({
            kcal: 247.5, protein: 46.5, carbs: 0, fat: 5.4, fiber: null,
        });
    });

    it("sums nutrients, leaving a key null only when nothing has it", () => {
        const total = sumNutrients([
            { kcal: 100, protein: 10, fiber: null },
            { kcal: 50.25, protein: 2, fiber: 3 },
        ]);
        expect(total.kcal).toBe(150.3);
        expect(total.fiber).toBe(3);
        expect(total.sugar).toBeNull();
    });
});

describe("food models", () => {
    const base = {
        sourceRef: { source: "usda", externalId: "1" },
        name: { en: "Chicken breast" },
        per100g,
    };

    it("accepts a valid reference food and fills searchTokens on validate", async () => {
        const food = new ReferenceFood(base);
        await food.validate();
        expect(food.searchTokens).toEqual(["chicken", "breast"]);
        expect(food.review.status).toBe("needs_review");
    });

    it("requires a name in at least one language", async () => {
        await expect(new ReferenceFood({ ...base, name: {} }).validate()).rejects.toThrow(/needs a name/);
        const { errors } = await validateAll([{ ...base, name: {} }]);
        expect(errors[0]).toMatch(/needs a name/);
    });

    it("rejects impossible nutrient values", async () => {
        const tooMuch = await validationErrors(new ReferenceFood({ ...base, per100g: { kcal: 500, protein: 60, carbs: 30, fat: 20 } }));
        expect(tooMuch["per100g.fat"]).toBeTruthy();
        const negative = await validationErrors(new ReferenceFood({ ...base, per100g: { ...per100g, protein: -1 } }));
        expect(negative["per100g.protein"]).toBeTruthy();
        const missing = await validationErrors(new ReferenceFood({ ...base, per100g: { kcal: 100 } }));
        expect(missing["per100g.protein"]).toBeTruthy();
    });

    it("only allows known sources", async () => {
        const errors = await validationErrors(new ReferenceFood({ ...base, sourceRef: { source: "scraped", externalId: "1" } }));
        expect(errors["sourceRef.source"]).toBeTruthy();
    });

    it("keeps custom foods tenant-scoped and requires their creator", () => {
        // Full validation needs a tenant context (tenantPlugin refuses without one), so check the schema.
        expect(CustomFood.schema.path("tenantId").isRequired).toBe(true);
        expect(CustomFood.schema.path("createdBy").isRequired).toBe(true);
        expect(ReferenceFood.schema.path("tenantId")).toBeUndefined();
    });

    it("maps unknown import categories to packaged", () => {
        expect(coerceCategory("dairy")).toBe("dairy");
        expect(coerceCategory("plant-based-foods")).toBe("packaged");
    });
});

describe("food seed files", () => {
    const dataDir = path.resolve(__dirname, "../data/foods");
    const records = SEED_FILES.flatMap((f) => JSON.parse(fs.readFileSync(path.join(dataDir, f), "utf8")));

    it("contain the three sources", () => {
        const sources = new Set(records.map((r) => r.sourceRef.source));
        expect([...sources].sort()).toEqual(["off", "recipe", "usda"]);
        expect(records.length).toBeGreaterThan(2000);
    });

    it("are all valid ReferenceFood documents with unique ids", async () => {
        const { prepared, errors } = await validateAll(records);
        expect(errors).toEqual([]);
        expect(prepared).toHaveLength(records.length);
    });

    it("give every USDA food and dish an Arabic name", () => {
        const missing = records.filter((r) => r.sourceRef.source !== "off" && !r.name.ar);
        expect(missing.map((r) => r.sourceRef.externalId)).toEqual([]);
    });

    it("keep recipes traceable to their ingredients", () => {
        const { doc } = prepareReferenceFood(records.find((r) => r.sourceRef.externalId === "koshari"));
        expect(doc.recipe.ingredients.length).toBeGreaterThan(5);
        expect(doc.searchTokens).toEqual(expect.arrayContaining(["كشري"]));
    });
});

describe("food seed loader safety", () => {
    it("refuses a live write to a database named prod without --prod, before touching it", async () => {
        const conn = ReferenceFood.db;
        const original = conn.name;
        conn.name = "prod";
        const write = vi.spyOn(ReferenceFood, "bulkWrite");
        try {
            await expect(
                seedFoods({ isDryRun: false, allowProd: false, files: ["egypt_dishes.json"] })
            ).rejects.toThrow(/Refusing to write to "prod"/);
            expect(write).not.toHaveBeenCalled();
        } finally {
            conn.name = original;
            write.mockRestore();
        }
    });
});
