const mongoose = require("mongoose");
const tenantPlugin = require("../plugins/tenantPlugin");
const { baseExerciseFields, applyExerciseHooks } = require("./exerciseSchemas");

/**
 * An exercise a gym's coach added because it isn't in the reference library (a machine-specific movement,
 * a gym's own variation). Shared with every coach in the gym, like custom foods, and never visible to other
 * gyms (tenantPlugin). Archiving hides it from search; plans that use it keep their snapshot.
 */
const customExerciseSchema = new mongoose.Schema(
    {
        ...baseExerciseFields(),
        createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
        updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    },
    { timestamps: true }
);

applyExerciseHooks(customExerciseSchema);
customExerciseSchema.plugin(tenantPlugin);

customExerciseSchema.index({ tenantId: 1, searchTokens: 1, archived: 1 });
customExerciseSchema.index({ tenantId: 1, primaryMuscle: 1, archived: 1 });
customExerciseSchema.index({ tenantId: 1, splitTags: 1, archived: 1 });
customExerciseSchema.index({ tenantId: 1, createdBy: 1, createdAt: -1 });

module.exports = mongoose.models.CustomExercise || mongoose.model("CustomExercise", customExerciseSchema);
