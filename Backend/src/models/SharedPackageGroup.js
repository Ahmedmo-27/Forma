const mongoose = require("mongoose");
const tenantPlugin = require("../plugins/tenantPlugin");

/** Mirrors Member.packageSnapshot — frozen terms for the shared sale. */
const groupPackageSnapshotSchema = new mongoose.Schema(
    {
        name: { type: String, required: true },
        activityType: { type: String, default: "gym" },
        duration: {
            type: String,
            enum: ["1 month", "3 months", "6 months", "1 year"],
            required: true,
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
        free_pt_sessions: { type: Number, default: 0 },
        includesOpenGym: { type: Boolean, default: true },
        opensAllClasses: { type: Boolean, default: false },
        opensClassIds: [{ type: mongoose.Schema.Types.ObjectId, ref: "Class" }],
        opensCategoryIds: [{ type: mongoose.Schema.Types.ObjectId, ref: "ClassCategory" }],
        classCredits: { type: Number, default: 0, min: 0 },
        locationScope: { type: String, enum: ["all", "branches"], default: "all" },
        eligibleLocationIds: [{ type: mongoose.Schema.Types.ObjectId, ref: "Location" }],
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
        classCreditsUsed: { type: Number, default: 0, min: 0 },
        freezeDaysUsed: { type: Number, default: 0, min: 0 },
        invitationsUsed: { type: Number, default: 0, min: 0 },
        holders: {
            type: [holderSchema],
            validate: {
                validator(v) {
                    return Array.isArray(v) && v.length === 2;
                },
                message: "Shared package groups require exactly two holders",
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
