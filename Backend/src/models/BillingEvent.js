const mongoose = require("mongoose");
const { enforceEgpCurrency } = require("./forceEgp");

/**
 * BillingEvent (Platform-Level, Append-Only Ledger)
 * Immutable ledger tracking every financial and lifecycle entitlement transition:
 * - purchase, upgrade, refund, revoke, price_change, manual_grant.
 *
 * Enforces append-only: updates and deletions are strictly prevented at schema level.
 */
const billingEventSchema = new mongoose.Schema(
    {
        tenantId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Tenant",
            required: true,
        },
        type: {
            type: String,
            required: true,
            enum: [
                "purchase",
                "upgrade",
                "refund",
                "revoke",
                "price_change",
                "manual_grant",
            ],
        },
        // Free-form type/plan key (gym, academy, legacy basic/gold/platinum, custom).
        planKey: {
            type: String,
            required: true,
            trim: true,
            lowercase: true,
        },
        // Preferred period for new events; legacy cycle/intervalCount kept for history.
        periodMonths: {
            type: Number,
            enum: [3, 6, 12, null],
            default: null,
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
        amount: {
            type: Number,
            required: true,
            default: 0,
        },
        currency: {
            type: String,
            required: true,
            default: "EGP",
            uppercase: true,
            trim: true,
        },
        actorId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: true,
        },
        actorType: {
            type: String,
            enum: ["User", "PlatformAdmin", "system"],
            default: "User",
        },
        externalRef: {
            type: String,
            default: null,
            index: true,
        },
        meta: {
            type: mongoose.Schema.Types.Mixed,
            default: () => ({}),
        },
    },
    {
        timestamps: { createdAt: true, updatedAt: false }, // Immutable: no updatedAt
    }
);

billingEventSchema.index({ tenantId: 1, createdAt: -1 });
billingEventSchema.index({ type: 1, createdAt: -1 });
billingEventSchema.index({ createdAt: -1 });

// Guard against modifications and deletions on the immutable ledger
const rejectMutation = function (next) {
    const err = new Error("BillingEventMutationError: Billing events are immutable append-only records.");
    if (typeof next === "function") return next(err);
    throw err;
};

billingEventSchema.pre("updateOne", rejectMutation);
billingEventSchema.pre("updateMany", rejectMutation);
billingEventSchema.pre("findOneAndUpdate", rejectMutation);
billingEventSchema.pre("findOneAndReplace", rejectMutation);
billingEventSchema.pre("deleteOne", rejectMutation);
billingEventSchema.pre("deleteMany", rejectMutation);
billingEventSchema.pre("findOneAndDelete", rejectMutation);

enforceEgpCurrency(billingEventSchema, { updates: false });

try {
    module.exports = mongoose.model("BillingEvent");
} catch (_) {
    module.exports = mongoose.model("BillingEvent", billingEventSchema);
}
