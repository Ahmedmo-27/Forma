const mongoose = require("mongoose");
const tenantPlugin = require("../plugins/tenantPlugin");
const { enforceEgpCurrency } = require("./forceEgp");

/**
 * Something a member or guest asked to buy in the member app. Every paid
 * action goes through one of these, whatever the payment mode.
 *
 * Pay at the gym (Phase 3): the order waits as pending_payment until reception
 * takes the money through the normal staff flow (assign package, session
 * drop-in), which marks it fulfilled and links what it created. Unpaid orders
 * expire (expiresAt) and release any held seat.
 *
 * InstaPay (Phase 4): the order waits as pending_payment until the member
 * uploads a transfer screenshot (awaiting_verification). Staff approve it (paid;
 * reception then adds the package with appOrderId) or reject it with a reason
 * (back to pending_payment for a new upload).
 *
 * Online (Phase 5): the app opens the gym's own payment provider (Paymob,
 * later Geidea) for this order. The provider's signed callback marks it paid,
 * and a package then goes on automatically (activationProblem says why not,
 * when reception has to finish it); a class drop-in confirms its booking.
 * Staff can refund an online payment in full through the provider.
 */
const ORDER_STATUSES = [
    "pending_payment",
    "awaiting_verification",
    "paid",
    "fulfilled",
    "expired",
    "cancelled",
    "rejected",
    "failed",
    "refunded",
];
const OPEN_ORDER_STATUSES = ["pending_payment", "awaiting_verification", "paid"];

const historySchema = new mongoose.Schema(
    {
        status: { type: String, enum: ORDER_STATUSES, required: true },
        at: { type: Date, default: Date.now },
        by: { type: String, enum: ["member", "staff", "system"], default: "system" },
        userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
        note: { type: String, default: "", trim: true, maxlength: 300 },
    },
    { _id: false }
);

const memberOrderSchema = new mongoose.Schema(
    {
        // Short code staff and members can read out: "AO-7K2Q9".
        orderNo: { type: String, required: true, trim: true },
        memberId: { type: mongoose.Schema.Types.ObjectId, ref: "Member", required: true },
        memberName: { type: String, default: "", trim: true, maxlength: 160 },
        viewer: { type: String, enum: ["member", "guest"], default: "member" },
        kind: { type: String, enum: ["package", "slot_drop_in"], required: true },
        // Snapshot of what was asked for, at the price shown in the app.
        item: {
            refType: { type: String, enum: ["package", "session"], required: true },
            refId: { type: mongoose.Schema.Types.ObjectId, required: true },
            name: { type: String, default: "", trim: true, maxlength: 160 },
            duration: { type: String, default: null },
            slotId: { type: mongoose.Schema.Types.ObjectId, ref: "SessionSlot", default: null },
            slotStartAt: { type: Date, default: null },
            locationId: { type: mongoose.Schema.Types.ObjectId, ref: "Location", default: null },
        },
        amount: { type: Number, required: true, min: 0 },
        currency: { type: String, default: "EGP" },
        paymentMode: { type: String, enum: ["at_gym", "instapay", "online"], required: true },
        status: { type: String, enum: ORDER_STATUSES, default: "pending_payment" },
        expiresAt: { type: Date, default: null },
        bookingId: { type: mongoose.Schema.Types.ObjectId, ref: "SlotBooking", default: null },
        // What reception's sale created.
        fulfilledSubscriptionId: { type: mongoose.Schema.Types.ObjectId, default: null },
        dropInId: { type: mongoose.Schema.Types.ObjectId, ref: "DropIn", default: null },
        fulfilledAt: { type: Date, default: null },
        fulfilledBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
        // InstaPay: the member's transfer screenshot, and staff's decision on it.
        // A rejected proof sends the order back to pending_payment so the member
        // can upload again; the reason stays here until the next upload.
        proof: {
            storageKey: { type: String, default: null },
            uploadedAt: { type: Date, default: null },
            uploads: { type: Number, default: 0 },
        },
        rejectionReason: { type: String, default: "", trim: true, maxlength: 300 },
        verifiedAt: { type: Date, default: null },
        verifiedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
        // Online: the provider's side of this payment.
        online: {
            provider: { type: String, enum: ["paymob", "geidea", null], default: null },
            // The provider's id for the checkout we started (Paymob intention id, Geidea session id).
            checkoutId: { type: String, default: null },
            checkoutUrl: { type: String, default: null },
            checkoutStartedAt: { type: Date, default: null },
            // The provider's id for the successful charge (needed to refund).
            transactionId: { type: String, default: null },
            // The provider's order id for that charge (Geidea refunds by order id).
            providerOrderId: { type: String, default: null },
            paidAt: { type: Date, default: null },
            amountCents: { type: Number, default: null },
            cardLast4: { type: String, default: null },
            lastFailure: { type: String, default: null, maxlength: 300 },
            // Set while a refund call is in flight, so two clicks never refund twice.
            refundStartedAt: { type: Date, default: null },
            refundedAt: { type: Date, default: null },
            refundedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
            refundTransactionId: { type: String, default: null },
            refundReason: { type: String, default: "", trim: true, maxlength: 300 },
        },
        // Paid online but the package could not go on by itself: reception adds it or refunds.
        activationProblem: { type: String, default: null, maxlength: 300 },
        // Retries from the app send the same key, so one tap never makes two orders.
        idempotencyKey: { type: String, default: null, trim: true, maxlength: 80 },
        history: { type: [historySchema], default: [] },
    },
    { timestamps: true }
);

memberOrderSchema.plugin(tenantPlugin);
enforceEgpCurrency(memberOrderSchema);
memberOrderSchema.index({ tenantId: 1, orderNo: 1 }, { unique: true });
memberOrderSchema.index(
    { tenantId: 1, memberId: 1, idempotencyKey: 1 },
    { unique: true, partialFilterExpression: { idempotencyKey: { $type: "string" } } }
);
memberOrderSchema.index({ tenantId: 1, memberId: 1, createdAt: -1 });
memberOrderSchema.index({ tenantId: 1, status: 1, createdAt: -1 });
memberOrderSchema.index({ tenantId: 1, status: 1, expiresAt: 1 });
memberOrderSchema.index(
    { tenantId: 1, "online.transactionId": 1 },
    { unique: true, partialFilterExpression: { "online.transactionId": { $type: "string" } } }
);

module.exports = mongoose.models.MemberOrder || mongoose.model("MemberOrder", memberOrderSchema);
module.exports.ORDER_STATUSES = ORDER_STATUSES;
module.exports.OPEN_ORDER_STATUSES = OPEN_ORDER_STATUSES;
