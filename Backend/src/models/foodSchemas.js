const mongoose = require("mongoose");
const { buildFoodSearchTokens } = require("../utils/foodSearchText");

/**
 * Pieces shared by ReferenceFood (platform-wide seed data) and CustomFood (one gym's foods).
 * Nutrients are per 100 g of the food as eaten, unless its name says raw or dry. sodiumMg is in mg.
 */

const FOOD_CATEGORIES = [
    "grains", "bread", "cereal", "legumes", "nuts", "vegetables", "fruits", "dairy", "eggs", "poultry",
    "meat", "fish", "fats", "sweets", "beverages", "supplements", "condiments", "snacks", "fastfood",
    "egyptian", "egyptian_dessert", "egyptian_drink", "packaged", "other",
];

const optionalNutrient = { type: Number, min: 0, default: null };
const requiredMacro = { type: Number, min: 0, required: true };

const per100gSchema = new mongoose.Schema(
    {
        kcal: { type: Number, min: 0, max: 950, required: true },
        protein: { ...requiredMacro, max: 100 },
        carbs: { ...requiredMacro, max: 100 },
        fat: { ...requiredMacro, max: 100 },
        fiber: { ...optionalNutrient, max: 100 },
        sugar: { ...optionalNutrient, max: 100 },
        satFat: { ...optionalNutrient, max: 100 },
        sodiumMg: { ...optionalNutrient, max: 100000 },
    },
    { _id: false }
);

per100gSchema.path("fat").validate(function (fat) {
    const total = (this.protein || 0) + (this.carbs || 0) + (fat || 0);
    return total <= 101; // 1 g slack for rounding on labels
}, "Protein, carbs and fat can't add up to more than 100 g per 100 g.");

const servingSchema = new mongoose.Schema(
    {
        label: {
            en: { type: String, trim: true, maxlength: 80, default: null },
            ar: { type: String, trim: true, maxlength: 80, default: null },
        },
        grams: { type: Number, required: true, min: 0.1, max: 5000 },
    },
    { _id: false }
);

/** Fields every food has, whatever its source. */
function baseFoodFields() {
    return {
        name: {
            en: { type: String, trim: true, maxlength: 200, default: null },
            ar: { type: String, trim: true, maxlength: 200, default: null },
        },
        aliases: {
            en: { type: [{ type: String, trim: true, maxlength: 80 }], default: [] },
            ar: { type: [{ type: String, trim: true, maxlength: 80 }], default: [] },
        },
        brand: { type: String, trim: true, maxlength: 120, default: null },
        category: { type: String, enum: FOOD_CATEGORIES, default: "other" },
        per100g: { type: per100gSchema, required: true },
        servings: { type: [servingSchema], default: [] },
        archived: { type: Boolean, default: false },
        searchTokens: { type: [String], default: [] },
    };
}

/** Returns an error message when a food has no name in either language, else null. */
function validateFoodName(food) {
    return food?.name?.en || food?.name?.ar ? null : "A food needs a name in English or Arabic.";
}

/** Requires a name in at least one language, and keeps searchTokens in step with the names. */
function applyFoodHooks(schema) {
    // `name` is a nested object (name.en / name.ar), not a path, so the check runs in the hook.
    // validateSync() doesn't run hooks, so validateFoodName is also called by the seed loader.
    schema.pre("validate", function () {
        const message = validateFoodName(this);
        if (message) this.invalidate("name", message);
        this.searchTokens = buildFoodSearchTokens(this);
    });

    schema.path("servings").validate(
        (list) => (list || []).length <= 12,
        "A food can have at most 12 serving sizes."
    );
}

/**
 * Category for imported data that uses its own tags (for example Open Food Facts "yogurts").
 * Unknown values fall back to "packaged" so an import never fails on a category.
 */
function coerceCategory(value) {
    return FOOD_CATEGORIES.includes(value) ? value : "packaged";
}

module.exports = {
    FOOD_CATEGORIES,
    per100gSchema,
    servingSchema,
    baseFoodFields,
    applyFoodHooks,
    validateFoodName,
    coerceCategory,
};
