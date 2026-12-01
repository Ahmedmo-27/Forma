const mongoose = require("mongoose");
const tenantPlugin = require("../plugins/tenantPlugin");
const { enforceEgpCurrency } = require("./forceEgp");

/**
 * Manual bank-transfer payment proofs. Created under runAsPlatform during
 * public signup / platform review; tenantId always set explicitly.
 */
const manualPaymentSchema = new mongoose.Schema(
    {
        paymentRef: {
            type: String,
            required: true,
            unique: true,
        },
        planKey: {
            type: String,
            required: true,
        },
        cycle: {
            type: String,
            required: true,
            enum: ["monthly", "yearly", "lifetime"],
        },
        intervalCount: {
            type: Number,
            min: 1,
            default: 1,
        },
        // Preferred billable period for type-based pricing (3|6|12).
        periodMonths: {
            type: Number,
            enum: [3, 6, 12, null],
            default: null,
        },
        amount: {
            type: Number,
            required: true,
        },
        currency: {
            type: String,
            default: "EGP",
            uppercase: true,
        },
        // Phase 2: distinguish platform deposit proofs from full-period payments.
        // Legacy rows without these fields are treated as full_period / period.
        paymentKind: {
            type: String,
            enum: ["full_period", "deposit", "deposit_settlement"],
            default: "full_period",
        },
        /** How the gym paid: visa | cash | instapay_bank_transfer */
        method: {
            type: String,
            enum: require("../constants/paymentMethods").MANUAL_PAYMENT_METHOD_ENUM,
            default: "instapay_bank_transfer",
        },
        percentOfPlan: {
            type: Number,
            min: 0,
            max: 100,
            default: null,
        },
        appliedToward: {
            type: String,
            enum: ["period", "deposit"],
            default: "period",
        },
        status: {
            type: String,
            enum: ["pending", "confirmed", "rejected"],
            default: "pending",
        },
        proofStorageKey: {
            type: String,
            default: null,
        },
        submittedBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            default: null,
        },
        notes: {
            type: String,
            default: "",
        },
        reviewedBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "PlatformUser",
            default: null,
        },
        reviewedAt: {
            type: Date,
            default: null,
        },
        rejectReason: {
            type: String,
            default: null,
        },
    },
    { timestamps: true }
);

manualPaymentSchema.plugin(tenantPlugin);
manualPaymentSchema.index({ status: 1, createdAt: -1 });
manualPaymentSchema.index({ tenantId: 1, status: 1, createdAt: -1 });
enforceEgpCurrency(manualPaymentSchema);

module.exports = mongoose.models.ManualPayment || mongoose.model("ManualPayment", manualPaymentSchema);
