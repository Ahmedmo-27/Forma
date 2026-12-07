const mongoose = require("mongoose");
const tenantPlugin = require("../plugins/tenantPlugin");
const { packagePromotionSchema } = require("./packagePromotionSchema");

const packageExceptionRequestSchema = new mongoose.Schema({
    member: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Member",
        required: true
    },
    basePackage: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Package",
        required: true
    },
    proposedBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        required: true
    },
    // Member app order this request sells (closed when the request is approved).
    appOrderId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "MemberOrder",
        default: null
    },
    status: {
        type: String,
        enum: ["pending", "accepted", "rejected"],
        default: "pending"
    },
    hasException: {
        type: Boolean,
        default: true
    },

    // Proposed package terms (override catalog defaults)
    name: { type: String, required: true },
    activityType: {
        type: String,
        required: true
    },
    categoryId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "SessionCategory",
        default: null,
    },
    duration: {
        type: String,
        // Free-form "N month(s)"; legacy "1 year" still accepted.
        required: true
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

    // Final gift list for this sale (catalog defaults + any assign-time extras)
    promotions: {
        type: [packagePromotionSchema],
        default: [],
    },

    // Subscription terms
    pricePaid: { type: Number, required: true },
    discountPercent: { type: Number, default: 0, min: 0, max: 100 },
    startDate: { type: Date, default: () => new Date() },
    endDate: { type: Date, default: null },
    isUpgrade: { type: Boolean, default: false },

    /**
     * Optional deposit / installment request from Sales/Receptionist
     * (approved by Owner/GM/Accountant). Shape mirrors Member paymentPlan inputs.
     */
    paymentPlan: {
        mode: { type: String, enum: ["full", "deposit", "installments"], default: "full" },
        listPrice: { type: Number, default: null },
        method: {
            type: String,
            enum: require("../constants/paymentMethods").PAYMENT_METHODS,
            default: null,
        },
        deposit: {
            initialPaid: { type: Number, default: null },
            initialPercent: { type: Number, default: null },
            initialPaidAt: { type: Date, default: null },
            settleBy: { type: Date, default: null },
            settleByMode: { type: String, enum: ["date", "period_days"], default: "date" },
            periodDays: { type: Number, default: null },
        },
        installmentScheduleMeta: {
            dueMode: {
                type: String,
                enum: ["equal_splits", "fixed_day_of_month"],
                default: "equal_splits",
            },
            dayOfMonth: { type: Number, default: null },
            count: { type: Number, default: null },
        },
        installments: [{
            agreedAmount: { type: Number, default: null },
            agreedPercent: { type: Number, default: null },
        }],
    },

    reason: { type: String, default: null },
    // Hand-entered Member ID to give the member on approval (first subscription only).
    requestedMemberId: { type: Number, default: null },

    /** Desk branch where the package was requested; linked onto the member on approval. */
    locationId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Location",
        default: null,
    },

    notificationMessage: { type: String, default: null },

    // Force shared enrollment even when catalog package is not isShared
    shareAsShared: {
        type: Boolean,
        default: false,
    },
    // Legacy single partner (normalize to sharePartners on approve)
    sharePartner: {
        mode: {
            type: String,
            enum: ["existing", "new", null],
            default: null,
        },
        systemId: { type: String, default: null, trim: true },
        name: { type: String, default: null, trim: true },
        phone: { type: String, default: null, trim: true },
    },
    sharePartners: [{
        mode: {
            type: String,
            enum: ["existing", "new", null],
            default: null,
        },
        systemId: { type: String, default: null, trim: true },
        name: { type: String, default: null, trim: true },
        phone: { type: String, default: null, trim: true },
    }],

    reviewedBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        default: null
    },
    reviewNote: { type: String, default: null }
}, { timestamps: true });

packageExceptionRequestSchema.plugin(tenantPlugin);
packageExceptionRequestSchema.index({ tenantId: 1, member: 1, status: 1 });
packageExceptionRequestSchema.index({ tenantId: 1, status: 1, createdAt: -1 });

try {
    module.exports = mongoose.model("PackageExceptionRequest");
} catch (_) {
    module.exports = mongoose.model("PackageExceptionRequest", packageExceptionRequestSchema);
}
