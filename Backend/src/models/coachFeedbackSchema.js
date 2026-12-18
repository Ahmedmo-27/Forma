const mongoose = require("mongoose");

/**
 * The coach's note on one logged workout (WorkoutLog and SelfWorkoutLog). One note per workout, no replies: the
 * owner wants no chat in Forma (2026-12-18). `coachName` is kept so the member sees who wrote it after a coach leaves.
 */
module.exports = new mongoose.Schema({
    text: { type: String, required: true, trim: true, maxlength: 1000 },
    by: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    coachName: { type: String, default: "" },
    at: { type: Date, required: true },
}, { _id: false });
