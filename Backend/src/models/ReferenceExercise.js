const mongoose = require("mongoose");
const { baseExerciseFields, applyExerciseHooks } = require("./exerciseSchemas");

/**
 * A platform-wide exercise that every gym's coaches can use in workout plans.
 *
 * Loaded from src/data/exercises/reference_exercises.json by src/scripts/seedExercises.js, upserted on `slug`.
 * Platform data, so no tenantPlugin: it holds no gym's information and gyms can't change it. A gym's own
 * exercises live in CustomExercise, and a gym links its machines to any exercise with ExerciseDeviceLink.
 *
 * Plans keep a name snapshot of each exercise, so re-seeding never changes a published plan.
 */
const REVIEW_STATUSES = ["needs_review", "reviewed"];

const referenceExerciseSchema = new mongoose.Schema(
    {
        ...baseExerciseFields(),
        slug: { type: String, required: true, trim: true, lowercase: true, match: /^[a-z0-9_]+$/, maxlength: 80 },
        // forma: written by Forma (data/exercises curated rows). free-exercise-db: imported from
        // github.com/yuhonas/free-exercise-db (Unlicense). datasetId is the dataset exercise whose photos and
        // instructions it uses, if any.
        sourceRef: {
            source: { type: String, enum: ["forma", "free-exercise-db"], default: "forma" },
            externalId: { type: String, default: null },
            datasetId: { type: String, default: null },
        },
        // Common gym exercises (they have Arabic names). Listed first when browsing.
        popular: { type: Boolean, default: false },
        review: {
            status: { type: String, enum: REVIEW_STATUSES, default: "needs_review" },
            reasons: { type: [String], default: [] },
        },
    },
    { timestamps: true }
);

applyExerciseHooks(referenceExerciseSchema);

referenceExerciseSchema.index({ slug: 1 }, { unique: true });
referenceExerciseSchema.index({ searchTokens: 1, archived: 1 });
referenceExerciseSchema.index({ primaryMuscle: 1, archived: 1 });
referenceExerciseSchema.index({ splitTags: 1, archived: 1 });
referenceExerciseSchema.index({ equipmentKey: 1, archived: 1 });

module.exports = mongoose.models.ReferenceExercise || mongoose.model("ReferenceExercise", referenceExerciseSchema);
module.exports.REVIEW_STATUSES = REVIEW_STATUSES;
