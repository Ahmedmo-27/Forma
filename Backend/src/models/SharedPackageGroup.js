const mongoose = require("mongoose");
const tenantPlugin = require("../plugins/tenantPlugin");
const { packagePromotionSchema } = require("./packagePromotionSchema");

/** Mirrors Member.packageSnapshot — frozen terms for the shared sale. */
const groupPackageSnapshotSchema = new mongoose.Schema(
    {
        name: { type: String, required: true },
        activityType: { type: String, default: "gym" },
        categoryId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "SessionCategory",
            default: null,
        },
        duration: {
            type: String,
            required: true,
            // Free-form "N month(s)"; legacy "1 year" still accepted.
        },
        accessType: {
            type: String,
            enum: ["unlimited", "sessions"],
            default: "unlimited",
        },
        sessionLimit: { type: Number, default: 0, min: 0 },
        price: { type: Number, required: true },
        freezeLimitDays: { type: Number, default: 0 },
        invitationLimit: { type: Number, default: 0 },
        renewalDiscountPercent: { type: Number, default: 0, min: 0, max: 100 },
        description: { type: String, default: null },
        hasException: { type: Boolean, default: false },
        isShared: { type: Boolean, default: true },
        sharedMemberCount: { type: Number, default: 2, min: 2, max: 10 },
        free_pt_sessions: { type: Number, default: 0 },
        includesOpenGym: { type: Boolean, default: true },
        opensAllSessions: { type: Boolean, default: false },
        opensSessionIds: [{ type: mongoose.Schema.Types.ObjectId, ref: "Session" }],
        opensCategoryIds: [{ type: mongoose.Schema.Types.ObjectId, ref: "SessionCategory" }],
        sessionCredits: { type: Number, default: 0, min: 0 },
        locationScope: { type: String, enum: ["all", "branches"], default: "all" },
        eligibleLocationIds: [{ type: mongoose.Schema.Types.ObjectId, ref: "Location" }],
        promotions: {
            type: [packagePromotionSchema],
            default: [],
        },
    },
    { _id: false }
);

const holderSchema = new mongoose.Schema(
    {
        member: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Member",
            required: true,
        },
        shareRole: {
            type: String,
            enum: ["primary", "secondary"],
            required: true,
        },
        subscriptionId: {
            type: Number,
            required: true,
        },
    },
    { _id: false }
);

const sharedPackageGroupSchema = new mongoose.Schema(
    {
        package: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Package",
            required: true,
        },
        packageSnapshot: {
            type: groupPackageSnapshotSchema,
            default: null,
        },
        startDate: { type: Date, required: true },
        endDate: { type: Date, required: true },
        subscriptionStatus: {
            type: String,
            enum: ["active", "cancelled", "expired", "completed"],
            default: "active",
        },
        sessionsUsed: { type: Number, default: 0, min: 0 },
        sessionCreditsUsed: { type: Number, default: 0, min: 0 },
        freezeDaysUsed: { type: Number, default: 0, min: 0 },
        invitationsUsed: { type: Number, default: 0, min: 0 },
        sharedMemberCount: { type: Number, default: 2, min: 2, max: 10 },
        holders: {
            type: [holderSchema],
            validate: {
                validator(v) {
                    if (!Array.isArray(v) || v.length < 2 || v.length > 10) return false;
                    const expected = Number(this?.sharedMemberCount);
                    if (Number.isFinite(expected) && expected >= 2) {
                        return v.length === expected;
                    }
                    return true;
                },
                message: "Shared package groups require holders to match sharedMemberCount (2–10)",
            },
        },
        pricePaid: { type: Number, default: 0, min: 0 },
        createdBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: true,
        },
        approvedBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            default: null,
        },
        cancelledAt: { type: Date, default: null },
        cancelledBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            default: null,
        },
    },
    { timestamps: true }
);

sharedPackageGroupSchema.plugin(tenantPlugin);
sharedPackageGroupSchema.index({ tenantId: 1, "holders.member": 1 });
sharedPackageGroupSchema.index({ tenantId: 1, subscriptionStatus: 1, endDate: 1 });

try {
    module.exports = mongoose.model("SharedPackageGroup");
} catch (_) {
    module.exports = mongoose.model("SharedPackageGroup", sharedPackageGroupSchema);
}
