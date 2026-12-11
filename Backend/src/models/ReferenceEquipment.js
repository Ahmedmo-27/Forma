const mongoose = require("mongoose");
const { buildFoodSearchTokens } = require("../utils/foodSearchText");
const { EQUIPMENT_TYPES } = require("./exerciseSchemas");
const { MUSCLE_GROUPS } = require("../utils/exerciseTaxonomy");

/**
 * The platform equipment catalog: every kind of machine, bench, bar and accessory an exercise can use, with a
 * picture, so coaches and members see which device an exercise means and not only its name.
 *
 * Loaded from src/data/exercises/reference_equipment.json by src/scripts/seedExercises.js (built by
 * scripts/exercises/build_library.py). `muscleGroups` and `exerciseCount` are worked out from the exercise
 * library when it is seeded.
 */
const EQUIPMENT_KINDS = ["free_weight", "bench_rack", "machine", "cable", "cardio", "bodyweight", "accessory"];

const referenceEquipmentSchema = new mongoose.Schema(
    {
        slug: { type: String, required: true, trim: true, lowercase: true, match: /^[a-z0-9_]+$/, maxlength: 80 },
        name: {
            en: { type: String, trim: true, maxlength: 120, required: true },
            ar: { type: String, trim: true, maxlength: 120, default: null },
        },
        aliases: {
            en: { type: [{ type: String, trim: true, maxlength: 80 }], default: [] },
            ar: { type: [{ type: String, trim: true, maxlength: 80 }], default: [] },
        },
        kind: { type: String, enum: EQUIPMENT_KINDS, required: true },
        equipmentType: { type: String, enum: EQUIPMENT_TYPES, required: true },
        image: {
            key: { type: String, trim: true, maxlength: 200, default: null },
        },
        muscleGroups: { type: [{ type: String, enum: MUSCLE_GROUPS }], default: [] },
        exerciseCount: { type: Number, default: 0 },
        review: {
            status: { type: String, enum: ["needs_review", "reviewed"], default: "needs_review" },
            reasons: { type: [String], default: [] },
        },
        archived: { type: Boolean, default: false },
        searchTokens: { type: [String], default: [] },
    },
    { timestamps: true }
);

referenceEquipmentSchema.pre("validate", function () {
    this.searchTokens = buildFoodSearchTokens(this);
});

referenceEquipmentSchema.index({ slug: 1 }, { unique: true });
referenceEquipmentSchema.index({ kind: 1, archived: 1 });

module.exports = mongoose.models.ReferenceEquipment || mongoose.model("ReferenceEquipment", referenceEquipmentSchema);
module.exports.EQUIPMENT_KINDS = EQUIPMENT_KINDS;
