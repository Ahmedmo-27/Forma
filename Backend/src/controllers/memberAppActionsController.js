/**
 * Member app actions (Phase 3–4): class bookings, orders (pay at the gym or by
 * InstaPay with a transfer screenshot), and freeze / PT requests. Mobile app only; each route is guarded by its module in
 * memberPortalRoutes.js. Runs in the member's tenant context (protectMember).
 */
const path = require("path");
const Member = require("../models/Member");
const logger = require("../utils/logger");
const { publishLive } = require("../utils/liveEvents");
const storageService = require("../services/storageService");
const {
    BookingError,
    bookSlot,
    cancelBooking,
    listMemberBookings,
    bookingView,
    PT_WINDOW_FIELDS,
} = require("../services/memberApp/booking");
const {
    joinWaitlist,
    leaveWaitlist,
    claimWaitlistSpot,
    hasWaitlistHold,
    listMemberWaitlist,
    entryView,
} = require("../services/memberApp/waitlist");
const {
    OrderError,
    createPackageOrder,
    listMemberOrders,
    getMemberOrder,
    cancelOrder,
    submitPaymentProof,
    orderView,
} = require("../services/memberApp/orders");
const {
    RequestError,
    createMemberRequest,
    listMemberRequests,
    cancelMemberRequest,
    requestView,
    freezeAllowance,
} = require("../services/memberApp/requests");

const {
    OnlinePaymentError,
    publicApiBase,
    startCheckout,
} = require("../services/memberApp/onlinePayments");
const { PaymentProviderError } = require("../services/memberApp/payments");

const KNOWN_ERRORS = [BookingError, OrderError, RequestError, OnlinePaymentError];

function showPrices(req) {
    return req.memberAppConfig?.catalog?.showPrices !== false;
}

function sendError(res, error, what) {
    if (KNOWN_ERRORS.some((E) => error instanceof E)) {
        return res.status(error.statusCode).json({ code: error.code, message: error.message, ...error.extra });
    }
    if (error instanceof PaymentProviderError) {
        // The gym's provider refused or was unreachable: never show its raw reply to members.
        logger.warn("member_app", `Member app ${what}: provider error`, { code: error.code, detail: error.detail });
        return res.status(502).json({ code: "PAYMENT_PROVIDER_ERROR", message: "The payment page could not open. Try again in a moment." });
    }
    logger.error("member_app", `Member app ${what} failed`, { error: error.message });
    return res.status(500).json({ message: "Something went wrong. Try again." });
}

async function loadMember(req) {
    const member = await Member.findById(req.memberAuth.memberId)
        .select(`name status isBlocked subscriptions freezeDaysUsed freeze ${PT_WINDOW_FIELDS}`)
        .exec();
    if (!member) {
        const err = new BookingError(401, "AUTH_MEMBER_SESSION_INVALID", "Please sign in again.");
        throw err;
    }
    return member;
}

// ── Bookings ─────────────────────────────────────────────────────────────────

const getMyBookings = async (req, res) => {
    try {
        const data = await listMemberBookings({ tenant: req.tenant, memberId: req.memberAuth.memberId, showPrices: showPrices(req) });
        return res.json(data);
    } catch (error) {
        return sendError(res, error, "bookings list");
    }
};

const createBooking = async (req, res) => {
    try {
        const member = await loadMember(req);
        const args = {
            tenant: req.tenant,
            member,
            viewer: req.memberAuth.viewer,
            config: req.memberAppConfig,
            slotId: req.body?.slotId,
            paymentMode: req.body?.paymentMode || null,
        };
        // A seat held for this member from the waitlist is booked through the hold.
        const held = await hasWaitlistHold({ slotId: args.slotId, memberId: member._id });
        const { booking, order } = held ? await claimWaitlistSpot(args) : await bookSlot(args);
        return res.status(201).json({ booking: bookingView(booking, { order, showPrices: showPrices(req) }) });
    } catch (error) {
        return sendError(res, error, "booking");
    }
};

const cancelMyBooking = async (req, res) => {
    try {
        const booking = await cancelBooking({
            bookingId: req.params.bookingId,
            memberId: req.memberAuth.memberId,
            by: "member",
            config: req.memberAppConfig,
        });
        return res.json({ booking: bookingView(booking) });
    } catch (error) {
        return sendError(res, error, "booking cancel");
    }
};

// ── Class waitlist ───────────────────────────────────────────────────────────

const getMyWaitlist = async (req, res) => {
    try {
        const entries = await listMemberWaitlist({ memberId: req.memberAuth.memberId });
        return res.json({ entries });
    } catch (error) {
        return sendError(res, error, "waitlist list");
    }
};

const joinMyWaitlist = async (req, res) => {
    try {
        const member = await loadMember(req);
        const { entry, position } = await joinWaitlist({
            tenant: req.tenant,
            member,
            slotId: req.params.slotId,
            config: req.memberAppConfig,
        });
        return res.status(201).json({ entry: entryView(entry, { rank: position }) });
    } catch (error) {
        return sendError(res, error, "waitlist join");
    }
};

const leaveMyWaitlist = async (req, res) => {
    try {
        const entry = await leaveWaitlist({ memberId: req.memberAuth.memberId, slotId: req.params.slotId });
        return res.json({ entry: entryView(entry) });
    } catch (error) {
        return sendError(res, error, "waitlist leave");
    }
};

const claimMyWaitlistSpot = async (req, res) => {
    try {
        const member = await loadMember(req);
        const { booking, order } = await claimWaitlistSpot({
            tenant: req.tenant,
            member,
            viewer: req.memberAuth.viewer,
            config: req.memberAppConfig,
            slotId: req.params.slotId,
            paymentMode: req.body?.paymentMode || null,
        });
        return res.status(201).json({ booking: bookingView(booking, { order, showPrices: showPrices(req) }) });
    } catch (error) {
        return sendError(res, error, "waitlist claim");
    }
};

// ── Orders ───────────────────────────────────────────────────────────────────

const getMyOrders = async (req, res) => {
    try {
        const orders = await listMemberOrders({ memberId: req.memberAuth.memberId, showPrices: showPrices(req) });
        return res.json({ orders });
    } catch (error) {
        return sendError(res, error, "orders list");
    }
};

const createOrder = async (req, res) => {
    try {
        const body = req.body || {};
        if (body.kind !== "package") {
            return res.status(400).json({ code: "INVALID_ORDER", message: "Class drop-ins are booked from the schedule." });
        }
        const member = await loadMember(req);
        const { order, replayed } = await createPackageOrder({
            tenant: req.tenant,
            member,
            viewer: req.memberAuth.viewer,
            config: req.memberAppConfig,
            packageId: body.packageId,
            paymentMode: body.paymentMode || "at_gym",
            idempotencyKey: body.idempotencyKey || req.get("Idempotency-Key") || null,
        });
        return res.status(replayed ? 200 : 201).json({ order: orderView(order, { showPrices: showPrices(req) }) });
    } catch (error) {
        return sendError(res, error, "order");
    }
};

const getMyOrder = async (req, res) => {
    try {
        const order = await getMemberOrder({ orderId: req.params.orderId, memberId: req.memberAuth.memberId });
        return res.json({ order: orderView(order, { showPrices: showPrices(req) }) });
    } catch (error) {
        return sendError(res, error, "order");
    }
};

/**
 * POST /orders/:orderId/checkout: open the gym's card payment page for an
 * unpaid card order. The app shows checkoutUrl and watches for returnUrl.
 */
const checkoutOrder = async (req, res) => {
    try {
        // Switched off by the owner: no new payment pages (callbacks for ones already open still land).
        if (!(req.memberAppConfig?.paymentModes || []).includes("online")) {
            return res.status(409).json({ code: "PAYMENT_MODE_UNAVAILABLE", message: "Card payments are not available at your gym right now." });
        }
        const member = await Member.findById(req.memberAuth.memberId).select("name phones email").lean().exec();
        if (!member) throw new BookingError(401, "AUTH_MEMBER_SESSION_INVALID", "Please sign in again.");
        const { order, checkoutUrl, returnUrl } = await startCheckout({
            tenant: req.tenant,
            member,
            orderId: req.params.orderId,
            apiBase: publicApiBase(req),
        });
        return res.json({ order: orderView(order, { showPrices: showPrices(req) }), checkoutUrl, returnUrl });
    } catch (error) {
        return sendError(res, error, "checkout");
    }
};

/** POST /orders/:orderId/proof (multipart, field "proof"): the InstaPay transfer screenshot. */
const uploadOrderProof = async (req, res) => {
    try {
        if (!req.file) {
            return res.status(400).json({ code: "PROOF_REQUIRED", message: "Attach a screenshot of your transfer." });
        }
        const tenantId = req.tenant._id;
        const { order, replacedKey } = await submitPaymentProof({
            orderId: req.params.orderId,
            memberId: req.memberAuth.memberId,
            storeProof: async () => {
                await storageService.persistUpload(tenantId, req.file);
                return path.basename(req.file.filename);
            },
        });
        if (replacedKey) {
            storageService.deleteFile(tenantId, replacedKey).catch((error) =>
                logger.warn("member_app", "Could not delete an old payment screenshot", { error: error.message })
            );
        }
        if (!order) {
            return res.status(409).json({ code: "ORDER_NOT_OPEN", message: "This order was closed before the upload finished." });
        }
        publishLive(tenantId, {
            type: "app-order",
            message: `${order.memberName || "A member"} sent an InstaPay screenshot for ${order.orderNo}`,
            orderId: String(order._id),
        });
        return res.json({ order: orderView(order, { showPrices: showPrices(req) }) });
    } catch (error) {
        return sendError(res, error, "payment proof");
    }
};

const cancelMyOrder = async (req, res) => {
    try {
        const order = await cancelOrder({ orderId: req.params.orderId, memberId: req.memberAuth.memberId, by: "member" });
        return res.json({ order: orderView(order, { showPrices: showPrices(req) }) });
    } catch (error) {
        return sendError(res, error, "order cancel");
    }
};

// ── Requests ─────────────────────────────────────────────────────────────────

const getMyRequests = async (req, res) => {
    try {
        const member = await loadMember(req);
        const requests = await listMemberRequests({ memberId: member._id });
        return res.json({ requests, freeze: freezeAllowance(member) });
    } catch (error) {
        return sendError(res, error, "requests list");
    }
};

const createRequest = async (req, res) => {
    try {
        const member = await loadMember(req);
        const request = await createMemberRequest({
            tenant: req.tenant,
            member,
            type: req.body?.type,
            body: req.body || {},
        });
        return res.status(201).json({ request: requestView(request) });
    } catch (error) {
        return sendError(res, error, "request");
    }
};

const cancelMyRequest = async (req, res) => {
    try {
        const request = await cancelMemberRequest({ requestId: req.params.requestId, memberId: req.memberAuth.memberId });
        return res.json({ request: requestView(request) });
    } catch (error) {
        return sendError(res, error, "request cancel");
    }
};

module.exports = {
    getMyBookings,
    createBooking,
    cancelMyBooking,
    getMyWaitlist,
    joinMyWaitlist,
    leaveMyWaitlist,
    claimMyWaitlistSpot,
    getMyOrders,
    getMyOrder,
    createOrder,
    uploadOrderProof,
    checkoutOrder,
    cancelMyOrder,
    getMyRequests,
    createRequest,
    cancelMyRequest,
};
