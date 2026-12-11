import { describe, it, expect } from "vitest";
import { createRequire } from "module";

const require = createRequire(import.meta.url);
const { matchPositions, remapNutritionMeals } = require("../services/coaching/logRemap");

describe("matchPositions", () => {
    it("matches by _id first, then by the n-th occurrence of the same exercise", () => {
        const oldList = [{ _id: "x1", exerciseId: "bench" }, { exerciseId: "fly" }, { exerciseId: "fly" }, { exerciseId: "gone" }];
        const newList = [{ exerciseId: "fly" }, { _id: "x1", exerciseId: "bench" }, { exerciseId: "fly" }];
        expect(matchPositions(oldList, newList, "exerciseId")).toEqual([1, 0, 2, -1]);
    });
});

describe("remapNutritionMeals", () => {
    it("follows meals by id or name and foods by id, dropping what was removed", () => {
        const oldDay = { meals: [
            { _id: "m1", name: "Breakfast", items: [{ foodId: "eggs" }, { foodId: "bread" }] },
            { name: "Snack", items: [{ foodId: "nuts" }] },
        ] };
        const newDay = { meals: [
            { name: "Snack", items: [{ foodId: "nuts" }] },
            { _id: "m1", name: "Breakfast", items: [{ foodId: "bread" }] },
        ] };
        const res = remapNutritionMeals(oldDay, newDay, [
            { mealIdx: 0, done: false, itemsDone: [0, 1] },
            { mealIdx: 1, done: true, itemsDone: [0] },
        ]);
        expect(res.meals).toEqual([
            { mealIdx: 1, done: false, itemsDone: [0] },
            { mealIdx: 0, done: true, itemsDone: [0] },
        ]);
        expect(res.dropped).toBe(1); // the eggs
    });
});
