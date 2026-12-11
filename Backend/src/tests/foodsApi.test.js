import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import ReferenceFood from "../models/ReferenceFood";
import CustomFood from "../models/CustomFood";
import { searchFoods, scoreFood } from "../services/foods/foodSearch";
import { createRequire } from "module";
// Same module instance as the one foodSearch requires, so resetting its cache takes effect.
const { editDistance, correctWord, resetVocabularyCache } = createRequire(import.meta.url)("../services/foods/foodSuggest");
import { createCustomFoodSchema, updateCustomFoodSchema } from "../validation/schemas";
import foodController from "../controllers/foodController";

const per100g = { kcal: 150, protein: 5, carbs: 25, fat: 3 };
const ref = (id, ar, en, extra = {}) => ({
    _id: id, name: { ar, en }, aliases: { ar: [], en: [] }, category: "egyptian", per100g, servings: [],
    sourceRef: { source: "recipe", externalId: id }, verified: false, review: { status: "needs_review" }, archived: false, ...extra,
});
const chain = (rows) => ({ select: () => ({ limit: () => ({ lean: async () => rows }) }) });

afterEach(() => vi.restoreAllMocks());
beforeEach(() => {
    resetVocabularyCache();
    vi.spyOn(ReferenceFood, "aggregate").mockResolvedValue([]);
});

describe("food search ranking", () => {
    it("puts an exact name above a food that only has the query as an alias", async () => {
        const tea = ref("a1", "شاي (بدون سكر)", "Tea", { aliases: { ar: ["شاي كشري"], en: [] }, sourceRef: { source: "usda", externalId: "1" } });
        const koshari = ref("a2", "كشري", "Koshari");
        vi.spyOn(ReferenceFood, "find").mockReturnValue(chain([tea, koshari]));
        vi.spyOn(CustomFood, "find").mockReturnValue(chain([]));
        const { foods } = await searchFoods({ query: "كشري" });
        expect(foods.map((f) => f.name.ar)).toEqual(["كشري", "شاي (بدون سكر)"]);
    });

    it("matches Arabic spelling variants when scoring", () => {
        expect(scoreFood(ref("x", "طعمية", null), "طعميه")).toBeGreaterThan(99);
        expect(scoreFood(ref("x", "أرز أبيض مطبوخ", null), "ارز")).toBeGreaterThan(84);
    });

    it("merges the gym's foods, marks them custom and unverified", async () => {
        vi.spyOn(ReferenceFood, "find").mockReturnValue(chain([ref("r1", "جبنة فيتا", "Feta")]));
        vi.spyOn(CustomFood, "find").mockReturnValue(chain([{ ...ref("c1", "جبنة دمياطي", null), sourceRef: undefined }]));
        const { foods, total } = await searchFoods({ query: "جبنه" });
        expect(total).toBe(2);
        const custom = foods.find((f) => f.id === "c1");
        expect(custom).toMatchObject({ kind: "custom", source: "custom", verified: false });
    });

    it("returns nothing for an empty query with no category, without querying", async () => {
        const find = vi.spyOn(ReferenceFood, "find");
        expect(await searchFoods({ query: "  " })).toEqual({ foods: [], total: 0, page: 1 });
        expect(find).not.toHaveBeenCalled();
    });

    it("searches only custom foods when source=custom", async () => {
        const refFind = vi.spyOn(ReferenceFood, "find");
        vi.spyOn(CustomFood, "find").mockReturnValue(chain([]));
        await searchFoods({ query: "x1", source: "custom" });
        expect(refFind).not.toHaveBeenCalled();
    });

    it("pages through the ranked list and reports the full total", async () => {
        const rows = Array.from({ length: 5 }, (_, i) => ref(`p${i}`, `فول ${i}`, `Beans ${i}`));
        vi.spyOn(ReferenceFood, "find").mockReturnValue(chain(rows));
        vi.spyOn(CustomFood, "find").mockReturnValue(chain([]));
        const first = await searchFoods({ query: "فول", limit: 2, page: 1 });
        const third = await searchFoods({ query: "فول", limit: 2, page: 3 });
        expect(first).toMatchObject({ total: 5, page: 1 });
        expect(first.foods).toHaveLength(2);
        expect(third.foods.map((f) => f.id)).toEqual(["p4"]);
        expect(new Set([...first.foods, ...third.foods].map((f) => f.id)).size).toBe(3);
    });
});

describe("spelling help", () => {
    const vocab = new Map([["chicken", 40], ["breast", 12], ["فراخ", 20], ["فول", 30], ["فوله", 1], ["oats", 5]]);

    it("measures typos, counting a swap of two letters as one", () => {
        expect(editDistance("chikcen", "chicken")).toBe(1);
        expect(editDistance("frakh", "فراخ")).toBeGreaterThan(2);
    });

    it("corrects a misspelt word, keeps a word some food starts with, and gives up when nothing is close", () => {
        expect(correctWord("chiken", vocab)).toBe("chicken");
        expect(correctWord("chikc", vocab)).toBe("chicken"); // a typo in what was typed so far
        expect(correctWord("فرخ", vocab)).toBe("فراخ");
        expect(correctWord("chick", vocab)).toBe("chick");
        expect(correctWord("pizza", vocab)).toBeNull();
        expect(correctWord("ab", vocab)).toBeNull(); // too short to guess
    });

    it("shows the corrected search when the query as typed finds nothing", async () => {
        vi.spyOn(ReferenceFood, "aggregate").mockResolvedValue([{ _id: "chicken", n: 40 }, { _id: "breast", n: 12 }]);
        const chickenBreast = ref("c1", "صدور فراخ", "Chicken breast", { sourceRef: { source: "usda", externalId: "9" } });
        vi.spyOn(ReferenceFood, "find").mockImplementation((filter) => {
            const words = JSON.stringify(filter);
            return chain(words.includes("chicken") ? [chickenBreast] : []);
        });
        vi.spyOn(ReferenceFood, "countDocuments").mockResolvedValue(0);
        vi.spyOn(CustomFood, "find").mockReturnValue(chain([]));
        const res = await searchFoods({ query: "chiken brest" });
        expect(res.showingResultsFor).toBe("Chicken breast");
        expect(res.foods.map((f) => f.id)).toEqual(["c1"]);
    });

    it("falls back to foods matching some of the words when nothing matches them all", async () => {
        const yogurt = ref("y1", "زبادي باللبن", "Yogurt");
        vi.spyOn(ReferenceFood, "find").mockImplementation((filter) => chain(filter.$or ? [yogurt] : []));
        vi.spyOn(CustomFood, "find").mockReturnValue(chain([]));
        const res = await searchFoods({ query: "لبن زبادي" });
        expect(res).toMatchObject({ loose: true, total: 1 });
    });
});

describe("custom food validation", () => {
    it("accepts an Arabic-only food and turns blank optional values into null", () => {
        const r = createCustomFoodSchema.safeParse({ name: { ar: "فول بالزيت الحار" }, per100g: { ...per100g, fiber: "" } });
        expect(r.success).toBe(true);
        expect(r.data.per100g.fiber).toBeNull();
    });

    it("rejects a food with no name, impossible macros, or sugar above carbs", () => {
        expect(createCustomFoodSchema.safeParse({ name: {}, per100g }).success).toBe(false);
        expect(createCustomFoodSchema.safeParse({ name: { en: "x" }, per100g: { kcal: 500, protein: 60, carbs: 40, fat: 20 } }).success).toBe(false);
        expect(createCustomFoodSchema.safeParse({ name: { en: "x" }, per100g: { ...per100g, sugar: 40 } }).success).toBe(false);
    });

    it("rejects an unknown category and an empty update", () => {
        expect(createCustomFoodSchema.safeParse({ name: { en: "x" }, per100g, category: "pizza" }).success).toBe(false);
        expect(updateCustomFoodSchema.safeParse({}).success).toBe(false);
        expect(updateCustomFoodSchema.safeParse({ archived: true }).success).toBe(true);
    });
});

describe("custom food permissions", () => {
    const me = "64b000000000000000000001";
    const other = "64b000000000000000000002";
    const res = () => {
        const r = { statusCode: 200, body: null };
        r.status = (c) => { r.statusCode = c; return r; };
        r.json = (b) => { r.body = b; return r; };
        return r;
    };

    it("lets the creator and a Head Coach manage a food, but not another coach", () => {
        const food = { createdBy: me };
        expect(foodController.canManage({ user: { id: me, role: "Coach" } }, food)).toBe(true);
        expect(foodController.canManage({ user: { id: other, role: "Coach" } }, food)).toBe(false);
        expect(foodController.canManage({ user: { id: other, role: "Head Coach" } }, food)).toBe(true);
    });

    it("refuses another coach's edit with 403 and saves nothing", async () => {
        const save = vi.fn();
        vi.spyOn(CustomFood, "findById").mockResolvedValue({ _id: "64b000000000000000000009", createdBy: me, save });
        const r = res();
        await foodController.updateCustom({ params: { id: "64b000000000000000000009" }, body: { brand: "x" }, user: { id: other, role: "Coach" } }, r);
        expect(r.statusCode).toBe(403);
        expect(save).not.toHaveBeenCalled();
    });

    it("records the signed-in user (req.user.id) as the creator", async () => {
        // The create stub throws after capturing its input, so nothing reaches the database or audit log.
        const create = vi.spyOn(CustomFood, "create").mockRejectedValue(Object.assign(new Error("stop"), { status: 418 }));
        const r = res();
        await foodController.createCustom({ query: { force: "true" }, body: { name: { ar: "x" }, per100g }, user: { id: me, role: "Coach" } }, r);
        expect(create.mock.calls[0][0]).toMatchObject({ createdBy: me, updatedBy: me });
    });

    it("rejects a malformed id with 400", async () => {
        const r = res();
        await foodController.getOne({ params: { kind: "custom", id: "nope" }, user: { id: me, role: "Coach" } }, r);
        expect(r.statusCode).toBe(400);
    });
});
