const mongoose = require("mongoose");
const tenantPlugin = require("../plugins/tenantPlugin");
const { packagePromotionSchema } = require("./packagePromotionSchema");

const packageSchema = new mongoose.Schema({
    name: {
        type: String,
        required: true,
        trim: true
    },

    activityType: {
        type: String,
        default: "gym"
    },

    // Product-line category when activityType is "sessions" (ref SessionCategory). Null for gym.
    categoryId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "SessionCategory",
        default: null,
    },

    duration: {
        type: String,
        required: true,
        // Free-form "N month(s)"; legacy "1 year" still accepted. Validated in Zod / packageDuration.
    },

    // unlimited = check-ins until endDate; sessions = burn one visit per check-in
    accessType: {
        type: String,
        enum: ["unlimited", "sessions"],
        default: "unlimited",
    },

    // Max check-ins when accessType is sessions (ignored for unlimited)
    sessionLimit: {
        type: Number,
        default: 0,
        min: 0,
    },

    price: {
        type: Number,
        required: true
    },

    // Max days a member on this package is allowed to freeze per subscription
    freezeLimitDays: {
        type: Number,
        default: 0
    },

    // How many invitation slots a member on this package gets
    invitationLimit: {
        type: Number,
        default: 0
    },

    // Discount % auto-applied on renewal (e.g. 15 for 15%)
    renewalDiscountPercent: {
        type: Number,
        default: 0,
        min: 0,
        max: 100
    },

    description: {
        type: String,
        default: null
    },

    isActive: {
        type: Boolean,
        default: true
    },

    // Shared membership with one pooled usage budget (requires tenant feature shared_packages)
    isShared: {
        type: Boolean,
        default: false,
    },

    // Total holders including primary when isShared (2–10)
    sharedMemberCount: {
        type: Number,
        default: 2,
        min: 2,
        max: 10,
    },

    // Member-specific package created when a sales manager proposes custom terms
    // Shown in the member app / web portal catalog (Shop). Staff-only when false.
    visibleInApp: {
        type: Boolean,
        default: true,
    },

    hasException: {
        type: Boolean,
        default: false
    },

    // Catalog package this exception was based on
    basedOn: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Package",
        default: null
    },

    // Member this exception package applies to (set on approval)
    forMember: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Member",
        default: null
    },

    createdBy:{
        type: mongoose.Schema.Types.ObjectId,
        ref:"User",
        required: true
    },

    free_pt_sessions: {
        type: Number,
        default: 0
    },

    // Session inclusions (ignored for gym types without sessions).
    // Legacy packages without these fields behave as open-gym only.
    includesOpenGym: {
        type: Boolean,
        default: true,
    },
    // Ultimate-style all-access: open gym + every session for the subscription period
    // (unlimited session credits; no need to pick categories/sessions).
    opensAllSessions: {
        type: Boolean,
        default: false,
    },
    opensSessionIds: [{
        type: mongoose.Schema.Types.ObjectId,
        ref: "Session",
    }],
    // Categories this package opens — every active session in these categories is covered.
    opensCategoryIds: [{
        type: mongoose.Schema.Types.ObjectId,
        ref: "SessionCategory",
    }],
    // Session credit pool when sessions or categories are opened (open gym does not debit this).
    // Ignored / treated as unlimited when opensAllSessions is true.
    sessionCredits: {
        type: Number,
        default: 0,
        min: 0,
    },
    // Optional split of sessionCredits per opened session/category (e.g. Upper 2, Mid 3, Lower 5).
    // Empty = one shared pool. When set, sessionCredits is their sum.
    sessionAllocations: {
        type: [{
        _id: false,
        refType: { type: String, enum: ["session", "category"], required: true },
        refId: { type: mongoose.Schema.Types.ObjectId, required: true },
        credits: { type: Number, required: true, min: 1 },
    }],
        default: [],
    },

    // Branch eligibility: all locations, or only the listed ones (one or many)
    locationScope: {
        type: String,
        enum: ["all", "branches"],
        default: "all",
    },
    eligibleLocationIds: [{
        type: mongoose.Schema.Types.ObjectId,
        ref: "Location",
    }],

    // Gift lines included with this catalog package (auto-fulfilled on assign).
    promotions: {
        type: [packagePromotionSchema],
        default: [],
    },

},
    { timestamps: true }
);

packageSchema.plugin(tenantPlugin);
packageSchema.index({ tenantId: 1, name: 1, hasException: 1 });
packageSchema.index({ tenantId: 1, isActive: 1 });
packageSchema.index({ tenantId: 1, isActive: 1, locationScope: 1 });

try {
    module.exports = mongoose.model("Package");
} catch (_) {
    module.exports = mongoose.model("Package", packageSchema);
}
