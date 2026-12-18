/**
 * Staff "App inbox" (Phase 3): what members asked for in the member app.
 *
 *   orders    packages to sell at reception, class drop-ins to collect on arrival
 *   bookings  upcoming class bookings
 *   requests  freeze and PT requests to approve or deny
 *
 * Reception completes a package order through the normal "Add package" flow on
 * the member profile (appOrderId) and a drop-in through the session drop-in sale,
 * so money is always recorded the usual way. This API lists, cancels, decides
 * requests, and checks InstaPay screenshots: approving marks the order paid
 * (reception still adds the package with appOrderId), rejecting sends it back
 * to the member with a reason.
 *
 * Card payments (Phase 5) need no desk work unless the package could not go
 * on by itself (activationProblem): reception adds it with Add package or
 * refunds it. Owners and general managers can refund any card payment in full.
 */
const mongoose = require("mongoose");
const MemberOrder = require("../models/MemberOrder");
const SlotBooking = require("../models/SlotBooking");
const MemberRequest = require("../models/MemberRequest");
const Member = require("../models/Member");
const Location = require("../models/Location");
const Tenant = require("../models/Tenant");
const { runAsPlatform } = require("../context/tenantContext");
const logger = require("../utils/logger");
const { writeAudit } = require("../utils/audit");
const storageService = require("../services/storageService");
const { detectMimeFromBuffer } = require("../utils/fileMagic");
const { OPEN_ORDER_STATUSES } = require("../models/MemberOrder");
const { cancelOrder, verifyPaymentProof, OrderError } = require("../services/memberApp/orders");
const { DEFAULT_PROOF_HOURS } = require("../services/memberApp/config");
const { cancelBooking, isPaidDropInBooking, BookingError } = require("../services/memberApp/booking");
const { reviewMemberRequest, RequestError } = require("../services/memberApp/requests");
const { refundOnlineOrder, OnlinePaymentError } = require("../services/memberApp/onlinePayments");
const { PaymentProviderError } = require("../services/memberApp/payments");

const KNOWN_ERRORS = [BookingError, OrderError, RequestError, OnlinePaymentError, PaymentProviderError];
const DAY_MS = 24 * 60 * 60 * 1000;

function sendError(res, error, what) {
    if (KNOWN_ERRORS.some((E) => error instanceof E)) {
        return res.status(error.statusCode).json({ code: error.code, message: error.message, ...error.extra });
    }
    logger.error("app_inbox", `App inbox ${what} failed`, { error: error.message });
    return res.status(500).json({ message: error.message || "Server error" });
}

/** systemId / memberId / phone for the people on a page of rows. */
async function memberCards(rows) {
    const ids = [...new Set(rows.map((r) => String(r.memberId)).filter(Boolean))];
    if (!ids.length) return new Map();
    const members = await Member.find({ _id: { $in: ids } })
        .select("name systemId memberId phone status isMember")
        .lean()
        .exec();
    return new Map(members.map((m) => [String(m._id), {
        id: String(m._id),
        name: m.name || "",
        systemId: m.systemId ?? null,
        memberId: m.memberId ?? null,
        phone: m.phone || "",
        status: m.status || null,
    }]));
}

function personFor(cards, row) {
    return cards.get(String(row.memberId)) || { id: String(row.memberId), name: row.memberName || "", systemId: null };
}

async function locationNames(ids) {
    const unique = [...new Set(ids.filter(Boolean).map(String))];
    if (!unique.length) return new Map();
    const rows = await Location.find({ _id: { $in: unique } }).select("name").lean().exec();
    return new Map(rows.map((l) => [String(l._id), l.name]));
}

/** Package orders carry no branch, so every branch sees them; drop-ins belong to their class's branch. */
function orderLocationFilter(req) {
    const clause = req.locationFilter?.locationId;
    if (!clause) return {};
    if (req.locationScope?.mode === "none") return { "item.locationId": clause };
    return { $or: [{ "item.locationId": clause }, { "item.locationId": null }] };
}

const listAppOrders = async (req, res) => {
    try {
        const open = req.query.status !== "closed";
        let filter = open
            ? { status: { $in: OPEN_ORDER_STATUSES } }
            : { status: { $nin: OPEN_ORDER_STATUSES } };
        if (req.query.status === "to_verify") filter = { status: "awaiting_verification" };
        // Paid by card but waiting for reception (package could not go on by itself).
        if (req.query.status === "needs_attention") filter = { status: "paid", activationProblem: { $type: "string" } };
        if (req.query.kind === "package" || req.query.kind === "slot_drop_in") filter.kind = req.query.kind;
        const orders = await MemberOrder.find({ ...filter, ...orderLocationFilter(req) })
            .sort(open ? { createdAt: 1 } : { updatedAt: -1 })
            .limit(Math.min(200, Number(req.query.limit) || 100))
            .lean()
            .exec();
        const [cards, locations] = await Promise.all([
            memberCards(orders),
            locationNames(orders.map((o) => o.item?.locationId)),
        ]);
        return res.json({
            orders: orders.map((o) => ({
                id: String(o._id),
                orderNo: o.orderNo,
                kind: o.kind,
                status: o.status,
                paymentMode: o.paymentMode,
                amount: o.amount,
                item: {
                    refId: o.item?.refId ? String(o.item.refId) : null,
                    name: o.item?.name || "",
                    duration: o.item?.duration || null,
                    slotStartAt: o.item?.slotStartAt || null,
                    slotId: o.item?.slotId ? String(o.item.slotId) : null,
                    locationName: o.item?.locationId ? locations.get(String(o.item.locationId)) || "" : "",
                },
                member: personFor(cards, o),
                viewer: o.viewer,
                hasProof: Boolean(o.proof?.storageKey),
                proofUploadedAt: o.proof?.uploadedAt || null,
                rejectionReason: o.rejectionReason || "",
                verifiedAt: o.verifiedAt || null,
                online: o.paymentMode === "online"
                    ? {
                        provider: o.online?.provider || null,
                        transactionId: o.online?.transactionId || null,
                        paidAt: o.online?.paidAt || null,
                        cardLast4: o.online?.cardLast4 || null,
                        refundedAt: o.online?.refundedAt || null,
                        refundReason: o.online?.refundReason || "",
                        refundable: ["paid", "fulfilled"].includes(o.status) && Boolean(o.online?.transactionId),
                    }
                    : null,
                activationProblem: o.activationProblem || null,
                expiresAt: o.expiresAt,
                createdAt: o.createdAt,
                updatedAt: o.updatedAt,
            })),
        });
    } catch (error) {
        return sendError(res, error, "orders list");
    }
};

const cancelAppOrder = async (req, res) => {
    try {
        const order = await cancelOrder({
            orderId: req.params.orderId,
            by: "staff",
            userId: req.user.id,
            note: String(req.body?.note || "").slice(0, 300),
        });
        await writeAudit({
            action: "member_app_order_cancelled",
            actor: req.user.id,
            actorRole: req.user.role,
            targetType: "member",
            targetId: order.memberId,
            meta: { orderId: order._id, orderNo: order.orderNo },
            req,
        });
        return res.json({ order: { id: String(order._id), status: order.status } });
    } catch (error) {
        return sendError(res, error, "order cancel");
    }
};

/** GET /orders/:orderId/proof: the member's InstaPay screenshot, for staff only. */
const getAppOrderProof = async (req, res) => {
    try {
        if (!mongoose.Types.ObjectId.isValid(String(req.params.orderId || ""))) {
            return res.status(404).json({ message: "Order not found" });
        }
        const order = await MemberOrder.findById(req.params.orderId).select("proof memberId").lean().exec();
        const key = order?.proof?.storageKey;
        if (!key) return res.status(404).json({ message: "No screenshot on this order" });
        const obj = await storageService.readObject(req.user.tenantId, key);
        const mime = obj ? detectMimeFromBuffer(obj.buffer) : null;
        if (!obj || !mime || !mime.startsWith("image/")) return res.status(404).json({ message: "Screenshot not found" });
        res.setHeader("Content-Type", mime);
        res.setHeader("X-Content-Type-Options", "nosniff");
        res.setHeader("Cache-Control", "private, no-store");
        res.setHeader("Content-Disposition", `inline; filename="${key.replace(/["\r\n]/g, "")}"`);
        return res.send(obj.buffer);
    } catch (error) {
        return sendError(res, error, "payment proof");
    }
};

/** POST /orders/:orderId/verify { decision: "approve"|"reject", reason } */
const verifyAppOrder = async (req, res) => {
    try {
        const decision = req.body?.decision === "approve" ? "approve" : "reject";
        const proofWithinHours = req.tenant?.settings?.memberApp?.payments?.instapay?.proofWithinHours || DEFAULT_PROOF_HOURS;
        const order = await verifyPaymentProof({
            orderId: req.params.orderId,
            decision,
            reason: req.body?.reason,
            userId: req.user.id,
            proofWithinHours,
        });
        await writeAudit({
            action: decision === "approve" ? "member_app_payment_verified" : "member_app_payment_rejected",
            actor: req.user.id,
            actorRole: req.user.role,
            targetType: "member",
            targetId: order.memberId,
            meta: { orderId: order._id, orderNo: order.orderNo, amount: order.amount, reason: order.rejectionReason || undefined },
            req,
        });
        return res.json({ order: { id: String(order._id), status: order.status } });
    } catch (error) {
        return sendError(res, error, "payment check");
    }
};

const listAppBookings = async (req, res) => {
    try {
        const days = Math.min(14, Math.max(1, Number(req.query.days) || 7));
        const now = new Date();
        const filter = {
            ...req.locationFilter,
            active: true,
            endAt: { $gte: now },
            startAt: { $lte: new Date(now.getTime() + days * DAY_MS) },
        };
        if (req.query.slotId && mongoose.Types.ObjectId.isValid(String(req.query.slotId))) {
            filter.slotId = req.query.slotId;
            delete filter.startAt;
            // The caller opened one known class, whatever the navbar branch is.
            delete filter.locationId;
        }
        const bookings = await SlotBooking.find(filter).sort({ startAt: 1 }).limit(500).lean().exec();
        const orderIds = bookings.map((b) => b.orderId).filter(Boolean);
        const [cards, locations, orders] = await Promise.all([
            memberCards(bookings),
            locationNames(bookings.map((b) => b.locationId)),
            orderIds.length
                ? MemberOrder.find({ _id: { $in: orderIds } }).select("paymentMode status orderNo").lean().exec()
                : [],
        ]);
        const orderById = new Map(orders.map((o) => [String(o._id), o]));
        return res.json({
            bookings: bookings.map((b) => ({
                id: String(b._id),
                slotId: String(b.slotId),
                name: b.sessionName || "",
                locationName: locations.get(String(b.locationId)) || "",
                startAt: b.startAt,
                endAt: b.endAt,
                status: b.status,
                coveredBy: b.coveredBy,
                // Paid already, at the desk or by card: only check-in is left.
                paid: isPaidDropInBooking(b),
                paidByCard: (() => {
                    const o = b.orderId ? orderById.get(String(b.orderId)) : null;
                    return Boolean(o && o.paymentMode === "online" && ["paid", "fulfilled"].includes(o.status));
                })(),
                orderNo: b.orderId ? orderById.get(String(b.orderId))?.orderNo || null : null,
                member: personFor(cards, b),
                viewer: b.viewer,
                createdAt: b.createdAt,
            })),
        });
    } catch (error) {
        return sendError(res, error, "bookings list");
    }
};

const cancelAppBooking = async (req, res) => {
    try {
        const booking = await cancelBooking({ bookingId: req.params.bookingId, by: "staff", userId: req.user.id });
        await writeAudit({
            action: "member_app_booking_cancelled",
            actor: req.user.id,
            actorRole: req.user.role,
            targetType: "member",
            targetId: booking.memberId,
            meta: { bookingId: booking._id, slotId: booking.slotId },
            req,
        });
        return res.json({ booking: { id: String(booking._id), status: booking.status } });
    } catch (error) {
        return sendError(res, error, "booking cancel");
    }
};

const listAppRequests = async (req, res) => {
    try {
        const open = req.query.status !== "closed";
        const filter = { type: { $ne: "pt_interest" }, status: open ? "pending" : { $ne: "pending" } };
        if (req.query.type === "freeze" || req.query.type === "pt_session") filter.type = req.query.type;
        const requests = await MemberRequest.find(filter)
            .sort(open ? { createdAt: 1 } : { updatedAt: -1 })
            .limit(Math.min(200, Number(req.query.limit) || 100))
            .populate("reviewedBy", "name")
            .lean()
            .exec();
        const cards = await memberCards(requests);
        return res.json({
            requests: requests.map((r) => ({
                id: String(r._id),
                type: r.type,
                status: r.status,
                freeze: r.type === "freeze" ? { startDate: r.freeze?.startDate || null, days: r.freeze?.days || null } : null,
                pt: r.type === "pt_session" ? { preferredTime: r.pt?.preferredTime || "" } : null,
                note: r.note || "",
                staffNote: r.staffNote || "",
                reviewedBy: r.reviewedBy?.name || null,
                reviewedAt: r.reviewedAt || null,
                member: personFor(cards, r),
                createdAt: r.createdAt,
            })),
        });
    } catch (error) {
        return sendError(res, error, "requests list");
    }
};

const reviewAppRequest = async (req, res) => {
    try {
        const decision = req.body?.decision === "approve" ? "approve" : "deny";
        const request = await reviewMemberRequest({
            requestId: req.params.requestId,
            decision,
            user: req.user,
            staffNote: req.body?.staffNote,
            startDate: req.body?.startDate,
            days: req.body?.days,
        });
        await writeAudit({
            action: decision === "approve" ? "member_app_request_approved" : "member_app_request_denied",
            actor: req.user.id,
            actorRole: req.user.role,
            targetType: "member",
            targetId: request.memberId,
            meta: { requestId: request._id, type: request.type, freeze: request.freeze },
            req,
        });
        return res.json({ request: { id: String(request._id), status: request.status } });
    } catch (error) {
        return sendError(res, error, "request review");
    }
};

/** POST /orders/:orderId/refund: give a card payment back in full through the gym's provider. */
const refundAppOrder = async (req, res) => {
    try {
        const reason = String(req.body?.reason || "").trim().slice(0, 300);
        if (reason.length < 3) {
            return res.status(400).json({ code: "REASON_REQUIRED", message: "Say why you are refunding." });
        }
        // Fresh keys: the request's cached tenant may predate a key change.
        const tenant = await runAsPlatform(
            () => Tenant.findById(req.user.tenantId).select("slug ownerUserId settings.memberApp").lean().exec(),
            { reason: "member_app_refund" }
        );
        const order = await refundOnlineOrder({
            tenant,
            orderId: req.params.orderId,
            userId: req.user.id,
            reason,
        });
        await writeAudit({
            action: "member_app_payment_refunded",
            actor: req.user.id,
            actorRole: req.user.role,
            targetType: "member",
            targetId: order.memberId,
            meta: {
                orderId: order._id,
                orderNo: order.orderNo,
                amount: order.amount,
                provider: order.online?.provider,
                transactionId: order.online?.transactionId,
                refundTransactionId: order.online?.refundTransactionId,
                reason,
            },
            req,
        });
        return res.json({ order: { id: String(order._id), status: order.status } });
    } catch (error) {
        return sendError(res, error, "refund");
    }
};

/** Counts for the inbox tabs and the check-in screen badge. */
const getAppInboxSummary = async (req, res) => {
    try {
        const now = new Date();
        const branch = orderLocationFilter(req);
        const [packageOrders, dropInOrders, requests, bookingsToday, toVerify, needsAttention] = await Promise.all([
            MemberOrder.countDocuments({ kind: "package", status: { $in: OPEN_ORDER_STATUSES }, ...branch }).exec(),
            MemberOrder.countDocuments({ kind: "slot_drop_in", status: { $in: OPEN_ORDER_STATUSES }, ...branch }).exec(),
            MemberRequest.countDocuments({ status: "pending", type: { $ne: "pt_interest" } }).exec(),
            SlotBooking.countDocuments({ ...req.locationFilter, active: true, endAt: { $gte: now }, startAt: { $lte: new Date(now.getTime() + DAY_MS) } }).exec(),
            MemberOrder.countDocuments({ status: "awaiting_verification", ...branch }).exec(),
            MemberOrder.countDocuments({ status: "paid", activationProblem: { $type: "string" }, ...branch }).exec(),
        ]);
        return res.json({ packageOrders, dropInOrders, requests, bookingsToday, toVerify, needsAttention });
    } catch (error) {
        return sendError(res, error, "summary");
    }
};

module.exports = {
    listAppOrders,
    cancelAppOrder,
    getAppOrderProof,
    verifyAppOrder,
    refundAppOrder,
    listAppBookings,
    cancelAppBooking,
    listAppRequests,
    reviewAppRequest,
    getAppInboxSummary,
};
