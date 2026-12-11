const mongoose = require("mongoose");
const tenantPlugin = require("../plugins/tenantPlugin");
const { baseFoodFields, applyFoodHooks } = require("./foodSchemas");

/**
 * A food that a gym's coach added because it isn't in the reference database: a local brand from its
 * printed label, a home recipe, and so on.
 *
 * Shared with every coach in the same gym (owner decision, 2026-12-09) and never visible to other gyms
 * (tenantPlugin). It always shows as unverified in the UI. When saved, the API warns if calories don't
 * match the macros (utils/foodNutrition.checkMacroConsistency) but doesn't refuse it.
 *
 * Archiving hides it from search. Plans that already use it keep their nutrient snapshot.
 */
const customFoodSchema = new mongoose.Schema(
    {
        ...baseFoodFields(),
        createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
        updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
        // Where the coach got the values from, for example "Package label" or "Own recipe".
        sourceNote: { type: String, trim: true, maxlength: 200, default: null },
    },
    { timestamps: true }
);

applyFoodHooks(customFoodSchema);
customFoodSchema.plugin(tenantPlugin);

customFoodSchema.index({ tenantId: 1, searchTokens: 1, archived: 1 });
customFoodSchema.index({ tenantId: 1, createdBy: 1, createdAt: -1 });

module.exports = mongoose.models.CustomFood || mongoose.model("CustomFood", customFoodSchema);
