/**
 * Member app orders (Phase 3: pay at the gym; Phase 4: InstaPay).
 *
 * A member asks for a package in the app; the order waits as pending_payment
 * until reception sells it through the normal "Add package" flow on the member
 * profile (memberController.assignPackage with appOrderId), which marks it
 * fulfilled. Class drop-ins are ordered through booking.js and fulfilled by the
 * desk's session drop-in sale. Unpaid orders expire after the gym's hold time.
 *
 * InstaPay package orders: the member transfers (orderNo in the transfer note)
 * and uploads a screenshot (submitPaymentProof → awaiting_verification, no
 * expiry while staff look). Staff approve (→ paid) or reject with a reason
 * (→ pending_payment again, with a fresh upload deadline). A paid order is
 * still completed by reception's "Add package" with appOrderId, so the money
 * is recorded on the subscription the usual way.
 */
const mongoose = require("mongoose");
const Package = require("../../models/Package");
const MemberOrder = require("../../models/MemberOrder");
const SlotBooking = require("../../models/SlotBooking");
const { OPEN_ORDER_STATUSES } = require("../../models/MemberOrder");
const { asMoney } = require("../../utils/dropInPricing");
const { publishLive } = require("../../utils/liveEvents");
const { createWithOrderNo, orderHistory } = require("./orderNumbers");
const { releaseSeatAndPromote, isOnSlotRoster, markBookingAttended } = require("./booking");
const { DEFAULT_PROOF_HOURS, ONLINE_HOLD_MINUTES } = require("./config");
const push = require("../push/memberPush");

const HOUR_MS = 60 * 60 * 1000;

class OrderError extends Error {
    constructor(status, code, message, extra = {}) {
        super(message);
        this.statusCode = status;
        this.code = code;
        this.extra = extra;
    }
}

const isValidId = (value) => mongoose.Types.ObjectId.isValid(String(value || ""));

function orderView(order, { showPrices = true } = {}) {
    if (!order) return null;
    return {
        id: String(order._id),
        orderNo: order.orderNo,
        kind: order.kind,
        status: order.status,
        paymentMode: order.paymentMode,
        amount: showPrices ? order.amount : null,
        currency: "EGP",
        item: {
            name: order.item?.name || "",
            duration: order.item?.duration || null,
            slotStartAt: order.item?.slotStartAt || null,
        },
        bookingId: order.bookingId ? String(order.bookingId) : null,
        expiresAt: order.expiresAt || null,
        proofUploadedAt: order.proof?.uploadedAt || null,
        rejectionReason: order.rejectionReason || null,
        verifiedAt: order.verifiedAt || null,
        // Card payments: what the member needs to see about theirs.
        online: order.paymentMode === "online"
            ? {
                paidAt: order.online?.paidAt || null,
                cardLast4: order.online?.cardLast4 || null,
                lastFailure: order.online?.lastFailure || null,
                refundedAt: order.online?.refundedAt || null,
                // Paid, but the gym has to finish adding the package.
                needsGym: Boolean(order.activationProblem) && order.status === "paid",
            }
            : null,
        createdAt: order.createdAt,
        updatedAt: order.updatedAt,
    };
}

/** Refuses when the gym does not take this payment mode in the app. */
function assertPaymentMode(config, paymentMode) {
    if (config?.modules?.purchases !== true) {
        throw new OrderError(403, "APP_MODULE_DISABLED", "Buying in the app is not available at your gym.");
    }
    if (!(config.paymentModes || []).includes(paymentMode)) {
        throw new OrderError(409, "PAYMENT_MODE_UNAVAILABLE", "This way to pay is not available at your gym.");
    }
}

/**
 * Ask for a package, to pay at the gym. One open package order per member;
 * a retry with the same idempotency key returns the first order.
 */
async function createPackageOrder({ tenant, member, viewer, config, packageId, paymentMode = "at_gym", idempotencyKey = null, now = new Date() }) {
    assertPaymentMode(config, paymentMode);
    if (member.isBlocked) throw new OrderError(403, "MEMBER_BLOCKED", "Your account is on hold. Please ask reception.");

    const key = idempotencyKey ? String(idempotencyKey).trim().slice(0, 80) : null;
    if (key) {
        const replay = await MemberOrder.findOne({ memberId: member._id, idempotencyKey: key }).exec();
        if (replay) return { order: replay, replayed: true };
    }

    if (!isValidId(packageId)) throw new OrderError(404, "PACKAGE_NOT_FOUND", "This package is no longer offered.");
    const pkg = await Package.findOne({
        _id: packageId,
        isActive: true,
        hasException: { $ne: true },
        forMember: null,
        visibleInApp: { $ne: false },
    })
        .select("name price duration")
        .lean()
        .exec();
    if (!pkg) throw new OrderError(404, "PACKAGE_NOT_FOUND", "This package is no longer offered.");
    const amount = asMoney(pkg.price, 0);
    if (!(amount > 0)) throw new OrderError(409, "PACKAGE_NOT_FOR_SALE", "Please ask reception about this package.");

    const open = await MemberOrder.findOne({
        memberId: member._id,
        kind: "package",
        status: { $in: OPEN_ORDER_STATUSES },
    }).exec();
    if (open) {
        throw new OrderError(409, "ORDER_ALREADY_OPEN", "You already have a package order in progress. Finish or cancel it first.", {
            orderId: String(open._id),
        });
    }

    const holdHours = paymentMode === "instapay"
        ? Number(config?.instapay?.proofWithinHours) || DEFAULT_PROOF_HOURS
        : paymentMode === "online"
            ? ONLINE_HOLD_MINUTES / 60
            : Number(config?.atGym?.holdHours) || 48;
    let order;
    try {
        order = await createWithOrderNo({
            memberId: member._id,
            memberName: member.name || "",
            viewer,
            kind: "package",
            item: { refType: "package", refId: pkg._id, name: pkg.name || "", duration: pkg.duration || null },
            amount,
            paymentMode,
            status: "pending_payment",
            expiresAt: new Date(now.getTime() + holdHours * HOUR_MS),
            idempotencyKey: key,
            history: [orderHistory("pending_payment", { by: "member" })],
        });
    } catch (error) {
        // Two taps raced with the same key: return the order that won.
        if (error?.code === 11000 && key) {
            const winner = await MemberOrder.findOne({ memberId: member._id, idempotencyKey: key }).exec();
            if (winner) return { order: winner, replayed: true };
        }
        throw error;
    }

    publishLive(tenant._id, {
        type: "app-order",
        message: paymentMode === "instapay"
            ? `${member.name || "A member"} is paying for ${pkg.name || "a package"} by InstaPay`
            : paymentMode === "online"
                ? `${member.name || "A member"} is paying for ${pkg.name || "a package"} by card`
                : `${member.name || "A member"} asked for ${pkg.name || "a package"} in the app`,
        orderId: String(order._id),
    });
    return { order, replayed: false };
}

async function listMemberOrders({ memberId, showPrices = true, limit = 30 }) {
    const orders = await MemberOrder.find({ memberId }).sort({ createdAt: -1 }).limit(limit).lean().exec();
    return orders.map((o) => orderView(o, { showPrices }));
}

/**
 * Cancel an unpaid order. Members cancel their own; staff any. A class
 * drop-in order also cancels its booking and frees the seat.
 */
async function cancelOrder({ orderId, memberId = null, by = "member", userId = null, note = "", now = new Date() }) {
    if (!isValidId(orderId)) throw new OrderError(404, "ORDER_NOT_FOUND", "Order not found.");
    const filter = { _id: orderId, status: "pending_payment" };
    if (memberId) filter.memberId = memberId;
    const order = await MemberOrder.findOneAndUpdate(
        filter,
        { $set: { status: "cancelled" }, $push: { history: orderHistory("cancelled", { by, userId, note }) } },
        { new: true }
    ).exec();
    if (!order) throw new OrderError(409, "ORDER_NOT_OPEN", "This order can no longer be cancelled.");
    if (by !== "member") push.notifyMember(order.memberId, "order_cancelled", push.orderParams(order));

    const held = order.bookingId
        ? await SlotBooking.findOne({ _id: order.bookingId, active: true }).select("slotId memberId").lean().exec()
        : null;
    if (held && await isOnSlotRoster(held)) {
        await markBookingAttended({ slotId: held.slotId, memberId: held.memberId, now });
    } else if (held) {
        const booking = await SlotBooking.findOneAndUpdate(
            { _id: order.bookingId, active: true },
            { $set: { status: "cancelled", active: false, cancelledAt: now, cancelledBy: by, cancelledByUser: userId || null } },
            { new: true }
        ).exec();
        if (booking) await releaseSeatAndPromote(booking.slotId);
    }
    return order;
}

async function getMemberOrder({ orderId, memberId }) {
    if (!isValidId(orderId)) throw new OrderError(404, "ORDER_NOT_FOUND", "Order not found.");
    const order = await MemberOrder.findOne({ _id: orderId, memberId }).exec();
    if (!order) throw new OrderError(404, "ORDER_NOT_FOUND", "Order not found.");
    return order;
}

/**
 * The member uploaded an InstaPay transfer screenshot. `storeProof(order)` saves
 * the file and returns its storage key; it runs only once the order is known to
 * take a proof. Returns { order, replacedKey } (the old screenshot, to delete).
 */
async function submitPaymentProof({ orderId, memberId, storeProof, now = new Date() }) {
    const current = await getMemberOrder({ orderId, memberId });
    if (current.paymentMode !== "instapay") {
        throw new OrderError(409, "PROOF_NOT_NEEDED", "This order is not paid by InstaPay.");
    }
    if (current.status !== "pending_payment") {
        throw new OrderError(409, "ORDER_NOT_AWAITING_PROOF", current.status === "awaiting_verification"
            ? "Your screenshot is already with the gym. They will check it soon."
            : "This order can no longer take a payment screenshot.");
    }
    if ((current.proof?.uploads || 0) >= 5) {
        throw new OrderError(409, "PROOF_LIMIT_REACHED", "Please contact the gym about this payment.");
    }
    const storageKey = await storeProof(current);
    const order = await MemberOrder.findOneAndUpdate(
        { _id: current._id, memberId, status: "pending_payment" },
        {
            $set: {
                status: "awaiting_verification",
                expiresAt: null,
                "proof.storageKey": storageKey,
                "proof.uploadedAt": now,
            },
            $inc: { "proof.uploads": 1 },
            $push: { history: orderHistory("awaiting_verification", { by: "member", note: "Transfer screenshot uploaded" }) },
        },
        { new: true }
    ).exec();
    if (!order) {
        // Cancelled or expired while the file was uploading.
        return { order: null, replacedKey: storageKey };
    }
    const replacedKey = current.proof?.storageKey && current.proof.storageKey !== storageKey ? current.proof.storageKey : null;
    return { order, replacedKey };
}

/**
 * Staff checked an InstaPay screenshot against their account.
 * approve → paid (reception then adds the package with appOrderId);
 * reject  → back to pending_payment with the reason and a new upload deadline.
 */
async function verifyPaymentProof({ orderId, decision, reason = "", userId = null, proofWithinHours = DEFAULT_PROOF_HOURS, now = new Date() }) {
    if (!isValidId(orderId)) throw new OrderError(404, "ORDER_NOT_FOUND", "Order not found.");
    const filter = { _id: orderId, paymentMode: "instapay", status: "awaiting_verification" };
    let update;
    if (decision === "approve") {
        update = {
            $set: { status: "paid", verifiedAt: now, verifiedBy: userId || null, rejectionReason: "" },
            $push: { history: orderHistory("paid", { by: "staff", userId, note: "InstaPay transfer verified" }) },
        };
    } else {
        const why = String(reason || "").trim().slice(0, 300);
        if (why.length < 3) throw new OrderError(400, "REASON_REQUIRED", "Tell the member why the screenshot was not accepted.");
        update = {
            $set: {
                status: "pending_payment",
                rejectionReason: why,
                expiresAt: new Date(now.getTime() + (Number(proofWithinHours) || DEFAULT_PROOF_HOURS) * HOUR_MS),
            },
            $push: { history: orderHistory("rejected", { by: "staff", userId, note: why }) },
        };
    }
    const order = await MemberOrder.findOneAndUpdate(filter, update, { new: true }).exec();
    if (!order) throw new OrderError(409, "ORDER_NOT_AWAITING_VERIFICATION", "This payment is no longer waiting for a check.");
    if (decision === "approve") {
        push.notifyMember(order.memberId, "instapay_approved", push.orderParams(order));
    } else {
        push.notifyMember(order.memberId, "instapay_rejected", push.orderParams(order, { reason: order.rejectionReason }));
    }
    return order;
}

/**
 * Reception sold the package an app order asked for (assignPackage with
 * appOrderId). Marks the order fulfilled; a second call is a no-op.
 * Returns the order, or null when it was not open for this member.
 */
async function fulfilPackageOrder({ orderId, memberId, subscriptionId = null, userId = null, now = new Date() }) {
    if (!isValidId(orderId)) return null;
    const order = await MemberOrder.findOneAndUpdate(
        { _id: orderId, memberId, kind: "package", status: { $in: OPEN_ORDER_STATUSES } },
        {
            $set: {
                status: "fulfilled",
                fulfilledSubscriptionId: subscriptionId || null,
                fulfilledAt: now,
                fulfilledBy: userId || null,
            },
            $push: { history: orderHistory("fulfilled", { by: "staff", userId, note: "Package added" }) },
        },
        { new: true }
    ).exec();
    if (order) push.notifyMember(order.memberId, "package_active", push.orderParams(order));
    return order;
}

/**
 * Reception sent the package for approval (Receptionist / Sales "request
 * package"): the order stops expiring while it waits. Returns the order or null.
 */
async function holdPackageOrderForApproval({ orderId, memberId, userId = null }) {
    if (!isValidId(orderId)) return null;
    return MemberOrder.findOneAndUpdate(
        { _id: orderId, memberId, kind: "package", status: "pending_payment" },
        {
            $set: { expiresAt: null },
            $push: { history: orderHistory("pending_payment", { by: "staff", userId, note: "Sent for approval" }) },
        },
        { new: true }
    ).exec();
}

/** The approval was declined: the order waits for reception again for a day. */
async function releasePackageOrderHold({ orderId, userId = null, now = new Date() }) {
    if (!isValidId(orderId)) return null;
    return MemberOrder.findOneAndUpdate(
        { _id: orderId, kind: "package", status: "pending_payment", expiresAt: null },
        {
            $set: { expiresAt: new Date(now.getTime() + 24 * HOUR_MS) },
            $push: { history: orderHistory("pending_payment", { by: "staff", userId, note: "Approval declined" }) },
        },
        { new: true }
    ).exec();
}

/** Reception sold the class drop-in for a reserved booking: close its order. */
async function fulfilDropInOrder({ orderId, dropInId, userId = null, now = new Date() }) {
    if (!orderId) return null;
    return MemberOrder.findOneAndUpdate(
        { _id: orderId, kind: "slot_drop_in", status: { $in: OPEN_ORDER_STATUSES } },
        {
            $set: { status: "fulfilled", dropInId: dropInId || null, fulfilledAt: now, fulfilledBy: userId || null },
            $push: { history: orderHistory("fulfilled", { by: "staff", userId, note: "Paid at reception" }) },
        },
        { new: true }
    ).exec();
}

/** Expire unpaid orders past their hold time (runs inside one tenant's context). */
async function expireUnpaidOrders(now = new Date()) {
    const stale = await MemberOrder.find({ status: "pending_payment", expiresAt: { $lt: now } })
        .select("_id bookingId paymentMode memberId orderNo item.name")
        .limit(1000)
        .lean()
        .exec();
    let expired = 0;
    for (const row of stale) {
        const res = await MemberOrder.updateOne(
            { _id: row._id, status: "pending_payment" },
            { $set: { status: "expired" }, $push: { history: orderHistory("expired", { note: "Not paid in time" }) } }
        ).exec();
        if (res.modifiedCount !== 1) continue;
        expired += 1;
        // An unpaid at-gym class drop-in lapses when the class ends: no push for that.
        if (!row.bookingId || row.paymentMode === "online") {
            push.notifyMember(row.memberId, "order_expired", push.orderParams(row));
        }
        if (row.bookingId) {
            // A card payment that never came frees the seat before the class;
            // an at-gym drop-in lapses when the class ends (a no-show).
            const closed = row.paymentMode === "online"
                ? { status: "cancelled", active: false, cancelledAt: now, cancelledBy: "system" }
                : { status: "no_show", active: false };
            const booking = await SlotBooking.findOneAndUpdate(
                { _id: row.bookingId, active: true },
                { $set: closed },
                { new: true }
            ).exec();
            if (booking) await releaseSeatAndPromote(booking.slotId);
        }
    }
    return expired;
}

module.exports = {
    OrderError,
    orderView,
    assertPaymentMode,
    createPackageOrder,
    listMemberOrders,
    getMemberOrder,
    cancelOrder,
    submitPaymentProof,
    verifyPaymentProof,
    fulfilPackageOrder,
    holdPackageOrderForApproval,
    releasePackageOrderHold,
    fulfilDropInOrder,
    expireUnpaidOrders,
};
