const mongoose = require("mongoose");
const tenantPlugin = require("../plugins/tenantPlugin");
const coachFeedbackSchema = require("./coachFeedbackSchema");

/**
 * A short video a PT client films of a lift for their coach (services/coaching/formClips). The phone uploads the
 * file straight to R2; the clip is "uploading" until the server has checked it. Deleted with its file after the
 * gym's retention (settings.coaching.formClipDays, 7 by default). The coach answers with a note (coachFeedback).
 */
const formClipSchema = new mongoose.Schema(
    {
        memberId: { type: mongoose.Schema.Types.ObjectId, ref: "Member", required: true },
        exercise: { type: String, default: "", trim: true, maxlength: 80 },
        note: { type: String, default: "", trim: true, maxlength: 300 },
        key: { type: String, required: true },
        sizeBytes: { type: Number, required: true, min: 1 },
        // "removed": the coach deleted the video once it was no longer needed; the record and note stay until retention.
        status: { type: String, enum: ["uploading", "ready", "removed"], default: "uploading" },
        // R2 multipart upload id while the parts are going up; null for a single-PUT upload or once finished.
        uploadId: { type: String, default: null },
        coachFeedback: { type: coachFeedbackSchema, default: null },
    },
    { timestamps: true }
);

formClipSchema.plugin(tenantPlugin);
formClipSchema.index({ tenantId: 1, memberId: 1, createdAt: -1 });
formClipSchema.index({ tenantId: 1, createdAt: 1 });

module.exports = mongoose.models.FormClip || mongoose.model("FormClip", formClipSchema);
