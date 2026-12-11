const mongoose = require("mongoose");
const { baseFoodFields, applyFoodHooks } = require("./foodSchemas");

/**
 * A platform-wide food that every gym's coaches can use in nutrition plans.
 *
 * Loaded from the reviewed seed files in src/data/foods by src/scripts/seedFoods.js. A food comes from:
 * - usda: USDA FoodData Central (public domain)
 * - recipe: a Forma standard recipe for an Egyptian or Arabic dish, computed from USDA ingredients
 * - off: Open Food Facts (ODbL; the UI must credit "Food data from Open Food Facts (ODbL)")
 * - edamam: reserved for a later live provider
 *
 * It is platform data, not tenant data, so there is no tenantPlugin: it holds no gym's information and is
 * read-only to gyms. A gym's own foods live in CustomFood.
 *
 * Plan items keep a snapshot of the nutrients they were added with, so re-seeding never changes a
 * published plan.
 */
const FOOD_SOURCES = ["usda", "recipe", "off", "edamam"];
const REVIEW_STATUSES = ["needs_review", "reviewed"];

const referenceFoodSchema = new mongoose.Schema(
    {
        ...baseFoodFields(),
        sourceRef: {
            source: { type: String, enum: FOOD_SOURCES, required: true },
            externalId: { type: String, required: true, trim: true, maxlength: 64 },
            dataset: { type: String, default: null },
            url: { type: String, default: null },
        },
        // true when the nutrient values come from lab or reference data (USDA). Recipe and label data are false.
        verified: { type: Boolean, default: false },
        // Recipe-computed dishes: ingredients with grams, raw and final mass, and a note.
        recipe: { type: mongoose.Schema.Types.Mixed, default: null },
        imageUrl: { type: String, default: null },
        review: {
            status: { type: String, enum: REVIEW_STATUSES, default: "needs_review" },
            reasons: { type: [String], default: [] },
            reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: "PlatformUser", default: null },
            reviewedAt: { type: Date, default: null },
        },
    },
    { timestamps: true }
);

applyFoodHooks(referenceFoodSchema);

referenceFoodSchema.index({ "sourceRef.source": 1, "sourceRef.externalId": 1 }, { unique: true });
referenceFoodSchema.index({ searchTokens: 1, archived: 1 });
referenceFoodSchema.index({ category: 1, archived: 1 });

module.exports = mongoose.models.ReferenceFood || mongoose.model("ReferenceFood", referenceFoodSchema);
module.exports.FOOD_SOURCES = FOOD_SOURCES;
module.exports.REVIEW_STATUSES = REVIEW_STATUSES;
