/**
 * Card payments in the member app (Phase 5), on the gym's own merchant account.
 *
 *   startCheckout        member opens the provider's hosted page for an order
 *   recordProviderEvent  the provider's signed callback: mark the order paid
 *                        (once per transaction), then put the package on the
 *                        member or confirm the class booking
 *   refundOnlineOrder    staff refund the whole payment through the provider
 *
 * A paid package that cannot go on by itself keeps status "paid" with
 * activationProblem set; reception adds it from the App inbox (Add package
 * with appOrderId, paid by visa) or refunds it.
 */
const mongoose = require("mongoose");
const Member = require("../../models/Member");
const MemberOrder = require("../../models/MemberOrder");
const SlotBooking = require("../../models/SlotBooking");
const DropIn = require("../../models/DropIn");
const { publishLive } = require("../../utils/liveEvents");
const logger = require("../../utils/logger");
const { closeRefundedSubscription, settleMembershipAfterPackageClose } = require("../../utils/subscriptionUtils");
const { orderHistory } = require("./orderNumbers");
const { releaseSeatAndPromote } = require("./booking");
const { ONLINE_HOLD_MINUTES } = require("./config");
const push = require("../push/memberPush");
const { providerCredentials, adapterFor, providerLabel } = require("./payments");
// Called through the module so tests can stand in for it.
const enrol = require("./enrolPackage");

const MINUTE_MS = 60 * 1000;
const CLOSED_UNPAID = ["pending_payment", "expired", "cancelled"];

class OnlinePaymentError extends Error {
    constructor(status, code, message, extra = {}) {
        super(message);
        this.statusCode = status;
        this.code = code;
        this.extra = extra;
    }
}

/** Where the provider can reach this API (PUBLIC_API_URL, else the request's own host). */
function publicApiBase(req) {
    const fromEnv = String(process.env.PUBLIC_API_URL || "").trim().replace(/\/+$/, "");
    if (fromEnv) return fromEnv;
    return `${req.protocol}://${req.get("host")}`;
}

function callbackUrls(base, provider, tenantSlug) {
    const root = `${base}/api/webhooks/${provider}/${encodeURIComponent(tenantSlug)}`;
    return { notificationUrl: root, redirectionUrl: `${root}/return` };
}

/** Provider references must be unique per attempt: "<orderId>-<time>". */
function referenceFor(order, now = new Date()) {
    return `${order._id}-${now.getTime().toString(36)}`;
}

function orderIdFromReference(reference) {
    const id = String(reference || "").split("-")[0];
    return mongoose.Types.ObjectId.isValid(id) ? id : null;
}

function toCents(amount) {
    return Math.round(Number(amount) * 100);
}

/**
 * Open (or reopen) the provider's checkout for one of the member's unpaid card orders.
 * @returns {{ order, checkoutUrl, returnUrl }}
 */
async function startCheckout({ tenant, member, orderId, apiBase, now = new Date() }) {
    if (!mongoose.Types.ObjectId.isValid(String(orderId || ""))) {
        throw new OnlinePaymentError(404, "ORDER_NOT_FOUND", "Order not found.");
    }
    const order = await MemberOrder.findOne({ _id: orderId, memberId: member._id }).exec();
    if (!order) throw new OnlinePaymentError(404, "ORDER_NOT_FOUND", "Order not found.");
    if (order.paymentMode !== "online") {
        throw new OnlinePaymentError(409, "NOT_A_CARD_ORDER", "This order is not paid by card.");
    }
    if (order.status !== "pending_payment") {
        throw new OnlinePaymentError(409, "ORDER_NOT_OPEN", ["paid", "fulfilled"].includes(order.status)
            ? "This order is already paid."
            : "This order can no longer be paid. Please start a new one.");
    }
    const resolved = providerCredentials(tenant);
    if (!resolved || !resolved.adapter.credentialsReady(resolved.credentials)) {
        throw new OnlinePaymentError(409, "PAYMENT_MODE_UNAVAILABLE", "Card payments are not available at your gym right now.");
    }

    // A class seat is held only until shortly before it starts.
    let expiresAt = new Date(now.getTime() + ONLINE_HOLD_MINUTES * MINUTE_MS);
    if (order.kind === "slot_drop_in" && order.item?.slotStartAt) {
        const startAt = new Date(order.item.slotStartAt);
        if (startAt <= now) throw new OnlinePaymentError(409, "SLOT_STARTED", "This class has already started.");
        if (startAt < expiresAt) expiresAt = startAt;
    }

    const urls = callbackUrls(apiBase, resolved.provider, tenant.slug);
    const checkout = await resolved.adapter.createCheckout({
        credentials: resolved.credentials,
        amountCents: toCents(order.amount),
        currency: "EGP",
        reference: referenceFor(order, now),
        itemName: order.item?.name || order.orderNo,
        customer: { name: member.name, phone: member.phones || member.phone || null, email: member.email || null },
        ...urls,
    });

    const updated = await MemberOrder.findOneAndUpdate(
        { _id: order._id, status: "pending_payment" },
        {
            $set: {
                "online.provider": resolved.provider,
                "online.checkoutId": checkout.checkoutId,
                "online.checkoutUrl": checkout.checkoutUrl,
                "online.checkoutStartedAt": now,
                "online.lastFailure": null,
                expiresAt,
            },
        },
        { new: true }
    ).exec();
    if (!updated) throw new OnlinePaymentError(409, "ORDER_NOT_OPEN", "This order can no longer be paid. Please start a new one.");
    return { order: updated, checkoutUrl: checkout.checkoutUrl, returnUrl: urls.redirectionUrl };
}

async function setProblem(orderId, message) {
    return MemberOrder.findOneAndUpdate(
        { _id: orderId },
        { $set: { activationProblem: String(message || "Needs reception").slice(0, 300) } },
        { new: true }
    ).exec();
}

/** A class paid by card: record the drop-in sale and confirm the booking. */
async function confirmPaidDropIn({ order, actorId, now = new Date() }) {
    const booking = order.bookingId ? await SlotBooking.findById(order.bookingId).exec() : null;
    if (!booking || !booking.active) {
        return { confirmed: false, message: "The class booking ended before the payment arrived. Refund it or add the member to the class." };
    }
    if (!actorId) return { confirmed: false, message: "The gym has no owner account to record the sale." };

    const buyer = await Member.findById(order.memberId).select("assignedSales").lean();
    const dropIn = await DropIn.create({
        kind: "session",
        locationId: order.item.locationId || booking.locationId,
        memberId: order.memberId,
        memberName: order.memberName || booking.memberName || "",
        guestName: "",
        sessionId: order.item.refId,
        slotId: order.item.slotId || booking.slotId,
        amount: order.amount,
        listPrice: order.amount,
        paymentMethod: "card",
        note: `Paid in the app (${order.orderNo})`,
        createdBy: actorId,
        soldBy: buyer?.assignedSales || null,
    });
    await SlotBooking.updateOne({ _id: booking._id, active: true }, { $set: { status: "confirmed" } }).exec();
    const fulfilled = await MemberOrder.findOneAndUpdate(
        { _id: order._id, status: "paid" },
        {
            $set: { status: "fulfilled", dropInId: dropIn._id, fulfilledAt: now, activationProblem: null },
            $push: { history: orderHistory("fulfilled", { by: "system", note: "Class booked and paid" }) },
        },
        { new: true }
    ).exec();
    if (fulfilled) push.notifyMember(fulfilled.memberId, "class_paid", push.orderParams(fulfilled));
    await Member.updateOne(
        { _id: order.memberId },
        { $push: { userlog: { type: "other", text: `Class paid by card in the app: ${order.item?.name || ""} (${order.orderNo})`, createdBy: actorId } } }
    ).exec().catch(() => {});
    return { confirmed: true, order: fulfilled, dropIn };
}

/**
 * Apply one verified provider event to its order. Safe to call any number of
 * times for the same transaction (the callback and the return page both do).
 *
 * @returns {{ outcome: string, order?: object }}
 */
async function recordProviderEvent({ tenant, event, now = new Date() }) {
    const orderId = orderIdFromReference(event.reference);
    if (!orderId) return { outcome: "unknown_order" };
    const order = await MemberOrder.findOne({ _id: orderId, paymentMode: "online" }).exec();
    if (!order) return { outcome: "unknown_order" };

    // Refunds and voids also call back; our own refund already updated the order.
    if (event.isRefundTransaction || event.refunded || event.voided) return { outcome: "ignored", order };
    if (!event.success) {
        if (event.pending) return { outcome: "pending", order };
        const updated = await MemberOrder.findOneAndUpdate(
            { _id: order._id, status: "pending_payment" },
            { $set: { "online.lastFailure": event.message || "The card payment did not go through." } },
            { new: true }
        ).exec();
        return { outcome: "declined", order: updated || order };
    }

    const expectedCents = toCents(order.amount);
    const mismatch = event.amountCents !== expectedCents || (event.currency && event.currency !== "EGP")
        ? `Paid ${event.amountCents / 100} ${event.currency || ""} but the order is ${order.amount} EGP. Check it in ${providerLabel(event.provider)}.`
        : null;

    const claimed = await MemberOrder.findOneAndUpdate(
        { _id: order._id, status: { $in: CLOSED_UNPAID }, "online.transactionId": null },
        {
            $set: {
                status: "paid",
                expiresAt: null,
                "online.provider": event.provider,
                "online.transactionId": event.transactionId,
                "online.providerOrderId": event.providerOrderId || null,
                "online.paidAt": now,
                "online.amountCents": event.amountCents,
                "online.cardLast4": event.cardLast4,
                "online.lastFailure": null,
                activationProblem: mismatch,
            },
            $push: { history: orderHistory("paid", { by: "system", note: `Paid by card${event.cardLast4 ? ` ending ${event.cardLast4}` : ""}` }) },
        },
        { new: true }
    ).exec();

    if (!claimed) {
        const current = await MemberOrder.findById(order._id).lean().exec();
        if (current?.online?.transactionId === event.transactionId) return { outcome: "duplicate", order: current };
        // A second successful charge for the same order: tell the gym to refund it.
        logger.warn("member_app", "second card payment for one order", { orderId: String(order._id), transactionId: event.transactionId });
        await MemberOrder.updateOne(
            { _id: order._id },
            { $push: { history: orderHistory(current?.status || "paid", { by: "system", note: `A second card payment (${event.transactionId}) came in. Refund it in ${providerLabel(event.provider)}.` }) } }
        ).exec();
        return { outcome: "second_payment", order: current };
    }

    const lateNote = order.status !== "pending_payment" ? "The payment arrived after the order had closed." : null;
    publishLive(tenant._id, {
        type: "app-order",
        message: `${claimed.memberName || "A member"} paid ${claimed.amount} EGP by card for ${claimed.item?.name || "an order"}`,
        orderId: String(claimed._id),
    });
    if (mismatch) return { outcome: "paid_needs_check", order: claimed };

    const actorId = tenant.ownerUserId || null;
    if (claimed.kind === "package") {
        if (!actorId) {
            return { outcome: "paid_needs_gym", order: await setProblem(claimed._id, "The gym has no owner account to record the sale.") };
        }
        let result;
        try {
            result = await enrol.activatePaidPackageOrder({ order: claimed, actorId, now });
        } catch (error) {
            logger.error("member_app", "online package activation failed", { orderId: String(claimed._id), error: error?.message });
            result = { activated: false, message: "Something went wrong adding the package." };
        }
        if (!result.activated) {
            const why = [lateNote, result.message].filter(Boolean).join(" ");
            return { outcome: "paid_needs_gym", order: await setProblem(claimed._id, why) };
        }
        publishLive(tenant._id, {
            type: "member",
            message: `${result.member.name} is now on ${claimed.item?.name || "a package"} · ${result.member.status}`,
            systemId: result.member.systemId,
            memberName: result.member.name,
            status: result.member.status,
            packageName: claimed.item?.name || "",
        });
        return { outcome: "activated", order: result.order };
    }

    const dropIn = await confirmPaidDropIn({ order: claimed, actorId, now });
    if (!dropIn.confirmed) return { outcome: "paid_needs_gym", order: await setProblem(claimed._id, dropIn.message) };
    return { outcome: "activated", order: dropIn.order };
}

/** Take back a package bought online: refund fields, close it, claw back its free PT. */
function refundPackageOnMember(member, order, { userId, reason, now }) {
    const sub = (member.subscriptions || []).find((s) => String(s._id) === String(order.fulfilledSubscriptionId));
    if (!sub) return false;
    const firstRefund = !(Number(sub.refundAmount) > 0) && !sub.refunded;
    sub.refundAmount = (Number(sub.refundAmount) || 0) + Number(order.amount);
    sub.refundReason = reason || "Refunded to card";
    sub.refundedBy = userId;
    sub.refundedAt = now;
    sub.refunded = true;
    sub.cancelled = true;
    sub.cancelledAt = now;
    sub.cancelledBy = userId;
    sub.subscriptionStatus = "cancelled";
    closeRefundedSubscription(sub, now);
    member.markModified("subscriptions");
    settleMembershipAfterPackageClose(member, now, userId);
    if (firstRefund) {
        const freePt = Number(sub.packageSnapshot?.free_pt_sessions) || 0;
        if (freePt > 0) member.PT_sessions = Math.max(0, (member.PT_sessions || 0) - freePt);
    }
    member.userlog = member.userlog || [];
    member.userlog.push({
        type: "other",
        text: `Package refunded to card: ${sub.packageSnapshot?.name || order.item?.name || "Package"}. Refund ${order.amount} EGP (${order.orderNo})${reason ? `: ${reason}` : ""}`,
        createdBy: userId,
    });
    return true;
}

/**
 * Refund a card-paid order in full through the gym's provider, then undo what
 * it gave: the package (refund fields, closed) or the class (seat freed, the
 * drop-in sale removed).
 */
async function refundOnlineOrder({ tenant, orderId, userId, reason = "", now = new Date() }) {
    if (!mongoose.Types.ObjectId.isValid(String(orderId || ""))) {
        throw new OnlinePaymentError(404, "ORDER_NOT_FOUND", "Order not found.");
    }
    const order = await MemberOrder.findOne({ _id: orderId, paymentMode: "online" }).exec();
    if (!order) throw new OnlinePaymentError(404, "ORDER_NOT_FOUND", "Order not found.");
    if (!["paid", "fulfilled"].includes(order.status) || !order.online?.transactionId) {
        throw new OnlinePaymentError(409, "ORDER_NOT_REFUNDABLE", "Only a paid card order can be refunded.");
    }
    let booking = null;
    if (order.kind === "slot_drop_in" && order.bookingId) {
        booking = await SlotBooking.findById(order.bookingId).lean().exec();
        if (booking?.status === "attended") {
            throw new OnlinePaymentError(409, "ORDER_ALREADY_USED", "The member already attended this class.");
        }
    }
    const adapter = adapterFor(order.online.provider);
    const resolved = providerCredentials(tenant);
    if (!adapter || !resolved || resolved.provider !== order.online.provider || !adapter.credentialsReady(resolved.credentials)) {
        throw new OnlinePaymentError(409, "ONLINE_KEYS_REQUIRED", "Your payment provider keys are missing. Add them in Member app settings.");
    }

    // Claim the refund so a double click cannot refund twice.
    const claimed = await MemberOrder.findOneAndUpdate(
        { _id: order._id, status: { $in: ["paid", "fulfilled"] }, "online.refundStartedAt": null },
        { $set: { "online.refundStartedAt": now } },
        { new: true }
    ).exec();
    if (!claimed) throw new OnlinePaymentError(409, "REFUND_IN_PROGRESS", "This refund is already being made.");

    let refund;
    try {
        refund = await adapter.refund({
            credentials: resolved.credentials,
            transactionId: order.online.transactionId,
            providerOrderId: order.online.providerOrderId || null,
            currency: "EGP",
            amountCents: order.online.amountCents || toCents(order.amount),
        });
    } catch (error) {
        await MemberOrder.updateOne({ _id: order._id }, { $set: { "online.refundStartedAt": null } }).exec();
        throw error;
    }

    const why = String(reason || "").trim().slice(0, 300);
    const refunded = await MemberOrder.findOneAndUpdate(
        { _id: order._id },
        {
            $set: {
                status: "refunded",
                "online.refundedAt": now,
                "online.refundedBy": userId || null,
                "online.refundTransactionId": refund.refundTransactionId,
                "online.refundReason": why,
                activationProblem: null,
            },
            $push: { history: orderHistory("refunded", { by: "staff", userId, note: why || "Refunded to card" }) },
        },
        { new: true }
    ).exec();
    if (refunded) push.notifyMember(refunded.memberId, "order_refunded", push.orderParams(refunded));

    // Undo what the payment gave. The money is already back, so a failure
    // here is logged for staff rather than failing the refund.
    try {
        if (order.kind === "package" && order.fulfilledSubscriptionId) {
            const member = await Member.findById(order.memberId);
            if (member && refundPackageOnMember(member, order, { userId, reason: why, now })) await member.save();
        } else if (order.kind === "slot_drop_in") {
            if (order.dropInId) await DropIn.deleteOne({ _id: order.dropInId }).exec();
            if (booking?.active) {
                const closed = await SlotBooking.findOneAndUpdate(
                    { _id: booking._id, active: true },
                    { $set: { status: "cancelled", active: false, cancelledAt: now, cancelledBy: "staff", cancelledByUser: userId || null } },
                    { new: true }
                ).exec();
                if (closed) await releaseSeatAndPromote(closed.slotId);
            }
            await Member.updateOne(
                { _id: order.memberId },
                { $push: { userlog: { type: "other", text: `Class refunded to card: ${order.item?.name || ""} (${order.orderNo})`, createdBy: userId } } }
            ).exec();
        }
    } catch (error) {
        logger.error("member_app", "undo after online refund failed", { orderId: String(order._id), error: error?.message });
    }
    return refunded;
}

module.exports = {
    OnlinePaymentError,
    publicApiBase,
    callbackUrls,
    referenceFor,
    orderIdFromReference,
    startCheckout,
    recordProviderEvent,
    confirmPaidDropIn,
    refundOnlineOrder,
};
