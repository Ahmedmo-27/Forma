/**
 * Class booking from the member app (Phase 3).
 *
 * A booking holds a seat on a SessionSlot from the moment it is made:
 * seats taken = attendees + bookedCount, and bookedCount moves only through an
 * atomic conditional $inc, so two people can never take the last seat.
 *
 * - Covered by the member's package: the booking is confirmed; the session is
 *   used when they check in at the desk (normal check-in, unchanged).
 * - Not covered: a drop-in. Paid at reception on arrival (at_gym): the booking
 *   is reserved and a MemberOrder (slot_drop_in) waits for the desk's drop-in
 *   sale. Paid by card in the app (online, Phase 5): the booking is reserved
 *   until the payment arrives (onlinePayments), then confirmed with a DropIn
 *   already recorded.
 *   Either way, paying only confirms the booking: the person checks in
 *   separately once check-in for the class opens (classCheckInController).
 *
 * When the person checks in, the booking becomes attended and the seat passes
 * to the attendee row. Bookings for classes that ended without a check-in are
 * marked no_show by the expiry job.
 */
const mongoose = require("mongoose");
const SessionSlot = require("../../models/SessionSlot");
const Session = require("../../models/Session");
const SlotBooking = require("../../models/SlotBooking");
const MemberOrder = require("../../models/MemberOrder");
const DropIn = require("../../models/DropIn");
const WaitlistEntry = require("../../models/WaitlistEntry");
const { isClosedSubscription } = require("../../utils/subscriptionUtils");
const { subscriptionUsableAtLocation } = require("../../utils/packageLocationEligibility");
const { packageOpensSession, hasSessionCreditQuota } = require("../../utils/sessionPackageUtils");
const { allowsSessionDropIns } = require("../../utils/tenantTypeBehavior");
const { getTenantDropInDefaults, asMoney } = require("../../utils/dropInPricing");
const { STAFF_OPENS_BEFORE_MS, STAFF_CLOSES_AFTER_MS } = require("../../utils/classCheckIn");
const { publishLive } = require("../../utils/liveEvents");
const { scheduleLook, classLook } = require("../../utils/classIcons");
const { signedImageUrl } = require("../../utils/signedImage");
const { createWithOrderNo, orderHistory } = require("./orderNumbers");
const { ONLINE_HOLD_MINUTES } = require("./config");
const push = require("../push/memberPush");

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

class BookingError extends Error {
    constructor(status, code, message, extra = {}) {
        super(message);
        this.statusCode = status;
        this.code = code;
        this.extra = extra;
    }
}

const isValidId = (value) => mongoose.Types.ObjectId.isValid(String(value || ""));

/**
 * The member's subscription that lets them into this class at `at`, or null.
 * Same rule as a package check-in at the desk: open, running at that time,
 * opens the session, has session credits left, and is usable at the class's branch.
 */
function findCoveringSubscription(member, { sessionId, categoryId = null, at, locationId = null }) {
    if (!member || member.status !== "active" || member.isBlocked) return null;
    const list = member.subscriptions || [];
    const when = new Date(at);
    for (let i = list.length - 1; i >= 0; i -= 1) {
        const sub = list[i];
        if (!sub || isClosedSubscription(sub)) continue;
        if (!sub.startDate || !sub.endDate) continue;
        if (new Date(sub.startDate) > when || new Date(sub.endDate) <= when) continue;
        if (!packageOpensSession(sub, sessionId, categoryId)) continue;
        if (!hasSessionCreditQuota(sub, sessionId, categoryId)) continue;
        if (!subscriptionUsableAtLocation(sub, locationId)) continue;
        return sub;
    }
    return null;
}

/** Drop-in price for a class, or null when the gym does not sell drop-ins for it. */
async function sessionDropInPrice(tenant, session) {
    if (!allowsSessionDropIns(tenant)) return null;
    if (!session || session.allowDropIn === false) return null;
    const defaults = await getTenantDropInDefaults(tenant._id);
    const amount = session.dropInPrice == null
        ? asMoney(defaults.defaultSessionDropInPrice)
        : asMoney(session.dropInPrice);
    return amount > 0 ? amount : null;
}

/** Ways to pay for a class drop-in in the app (InstaPay is for packages only). */
const DROP_IN_PAYMENT_MODES = ["at_gym", "online"];

/** The drop-in payment modes this viewer can use right now. */
function dropInPaymentModes(config) {
    if (config?.modules?.purchases !== true) return [];
    return DROP_IN_PAYMENT_MODES.filter((mode) => (config.paymentModes || []).includes(mode));
}

/** True when this viewer can buy a drop-in through the app right now. */
function canBuyDropIns(config) {
    return dropInPaymentModes(config).length > 0;
}

/** Take one seat if one is left. Returns false when the class is full or gone. */
async function takeSeat(slotId) {
    const result = await SessionSlot.updateOne(
        {
            _id: slotId,
            status: "scheduled",
            $expr: {
                $lt: [
                    { $add: [{ $size: { $ifNull: ["$attendees", []] } }, { $ifNull: ["$bookedCount", 0] }] },
                    "$capacity",
                ],
            },
        },
        { $inc: { bookedCount: 1 } }
    ).exec();
    return result.modifiedCount === 1;
}

async function releaseSeat(slotId) {
    await SessionSlot.updateOne(
        { _id: slotId, bookedCount: { $gt: 0 } },
        { $inc: { bookedCount: -1 } }
    ).exec();
}

/**
 * A seat opened on a class (a booking was cancelled or lapsed): offer it to the
 * class's waitlist. Best-effort: a failure here never fails the caller.
 */
async function promoteWaitlist(slotId) {
    if (!slotId) return;
    // Required here: waitlist.js depends on this module.
    const { processWaitlistSafely } = require("./waitlist");
    await processWaitlistSafely(slotId);
}

/** releaseSeat, then offer the freed seat to the waitlist. */
async function releaseSeatAndPromote(slotId) {
    await releaseSeat(slotId);
    await promoteWaitlist(slotId);
}

/** True when the member is already checked in to this class. */
async function isOnSlotRoster({ slotId, memberId }) {
    return Boolean(await SessionSlot.exists({ _id: slotId, "attendees.memberId": memberId }).exec());
}

/** A class drop-in that is paid for (at the desk or by card) and waits for check-in. */
function isPaidDropInBooking(booking) {
    return booking?.coveredBy === "drop_in" && booking.status === "confirmed";
}

function bookingView(booking, { order = null, showPrices = true } = {}) {
    if (!booking) return null;
    return {
        id: String(booking._id),
        slotId: String(booking.slotId),
        sessionId: String(booking.sessionId),
        name: booking.sessionName || "",
        locationId: String(booking.locationId),
        startAt: booking.startAt,
        endAt: booking.endAt,
        status: booking.status,
        coveredBy: booking.coveredBy,
        order: order
            ? {
                id: String(order._id),
                orderNo: order.orderNo,
                status: order.status,
                paymentMode: order.paymentMode || "at_gym",
                amount: showPrices ? order.amount : null,
            }
            : null,
        cancelledBy: booking.cancelledBy || null,
        createdAt: booking.createdAt,
    };
}

/**
 * Book a class for the signed-in member or guest.
 *
 * @param {object} args
 * @param {object} args.tenant   req.tenant
 * @param {object} args.member   Member doc or lean object (needs subscriptions, status, isBlocked, name)
 * @param {"member"|"guest"} args.viewer
 * @param {object} args.config   req.memberAppConfig
 * @param {string} args.slotId
 * @param {boolean} [args.seatHeld]  the member claims a seat their waitlist hold
 *   already counts on the slot: no seat is taken, none is released on failure
 *   (the hold keeps it), and the booking window is not checked again.
 */
/** Members with active PT (as the desk counts it) see the gym's extra days ahead (owner, 2026-12-18). */
const PT_WINDOW_FIELDS = "couch_subscription_status PT_sessions_expDate";
function bookingWindowDays(config, member, now = new Date()) {
    const base = Number(config?.booking?.windowDays) || 7;
    const extra = Number(config?.booking?.ptPriorityDays) || 0;
    const expires = member?.PT_sessions_expDate ? new Date(member.PT_sessions_expDate) : null;
    const activePt = member?.couch_subscription_status === "active" && (!expires || expires >= new Date(now.getTime() - DAY_MS));
    return activePt ? base + extra : base;
}

async function bookSlot({ tenant, member, viewer, config, slotId, paymentMode = null, now = new Date(), seatHeld = false }) {
    if (!isValidId(slotId)) throw new BookingError(404, "SLOT_NOT_FOUND", "This class is no longer on the schedule.");
    if (member.isBlocked) throw new BookingError(403, "MEMBER_BLOCKED", "Your account is on hold. Please ask reception.");

    const slot = await SessionSlot.findById(slotId)
        .select("sessionId locationId startAt endAt capacity status attendees.memberId bookedCount")
        .lean()
        .exec();
    if (!slot || slot.status !== "scheduled") {
        throw new BookingError(404, "SLOT_NOT_FOUND", "This class is no longer on the schedule.");
    }
    const startAt = new Date(slot.startAt);
    if (startAt <= now) throw new BookingError(409, "SLOT_STARTED", "This class has already started.");
    const windowDays = bookingWindowDays(config, member, now);
    if (!seatHeld && startAt.getTime() > now.getTime() + windowDays * DAY_MS) {
        throw new BookingError(409, "OUTSIDE_BOOKING_WINDOW", `You can book up to ${windowDays} days ahead.`, { windowDays });
    }

    const session = await Session.findOne({ _id: slot.sessionId, isActive: true, visibleInApp: { $ne: false } })
        .select("name categoryId allowDropIn dropInPrice")
        .lean()
        .exec();
    if (!session) throw new BookingError(404, "SLOT_NOT_FOUND", "This class is no longer on the schedule.");

    const memberId = String(member._id);
    if ((slot.attendees || []).some((a) => String(a.memberId) === memberId)) {
        throw new BookingError(409, "ALREADY_BOOKED", "You are already on this class.");
    }
    const existing = await SlotBooking.findOne({ slotId: slot._id, memberId: member._id, active: true }).lean().exec();
    if (existing) throw new BookingError(409, "ALREADY_BOOKED", "You are already on this class.", { bookingId: String(existing._id) });

    const maxActive = Number(config?.booking?.maxActiveBookings) || 3;
    const activeCount = await SlotBooking.countDocuments({
        memberId: member._id,
        active: true,
        startAt: { $gt: now },
    }).exec();
    if (activeCount >= maxActive) {
        throw new BookingError(409, "BOOKING_LIMIT", `You can hold up to ${maxActive} upcoming bookings.`, { maxActiveBookings: maxActive });
    }

    const covering = viewer === "member"
        ? findCoveringSubscription(member, {
            sessionId: slot.sessionId,
            categoryId: session.categoryId,
            at: startAt,
            locationId: slot.locationId,
        })
        : null;
    let dropInPrice = null;
    let dropInMode = null;
    if (!covering) {
        const modes = dropInPaymentModes(config);
        dropInPrice = modes.length ? await sessionDropInPrice(tenant, session) : null;
        if (dropInPrice == null) {
            throw new BookingError(409, "NOT_COVERED", "Your package does not include this class. Please ask reception.");
        }
        // Older apps send no mode: they pay at the gym when the gym allows it.
        dropInMode = paymentMode || (modes.includes("at_gym") ? "at_gym" : modes[0]);
        if (!modes.includes(dropInMode)) {
            throw new BookingError(409, "PAYMENT_MODE_UNAVAILABLE", "This way to pay is not available at your gym.");
        }
    }

    if (!seatHeld && !(await takeSeat(slot._id))) {
        throw new BookingError(409, "SLOT_FULL", "This class is full.");
    }
    const giveSeatBack = () => (seatHeld ? Promise.resolve() : releaseSeat(slot._id));

    let booking;
    try {
        booking = await SlotBooking.create({
            slotId: slot._id,
            sessionId: slot.sessionId,
            locationId: slot.locationId,
            startAt: slot.startAt,
            endAt: slot.endAt,
            sessionName: session.name || "",
            memberId: member._id,
            memberName: member.name || "",
            viewer,
            status: covering ? "confirmed" : "reserved",
            active: true,
            coveredBy: covering ? "package" : "drop_in",
            subscriptionId: covering?._id || null,
        });
    } catch (error) {
        await giveSeatBack();
        if (error?.code === 11000) throw new BookingError(409, "ALREADY_BOOKED", "You are already on this class.");
        throw error;
    }

    let order = null;
    if (!covering) {
        try {
            order = await createWithOrderNo({
                memberId: member._id,
                memberName: member.name || "",
                viewer,
                kind: "slot_drop_in",
                item: {
                    refType: "session",
                    refId: session._id,
                    name: session.name || "",
                    slotId: slot._id,
                    slotStartAt: slot.startAt,
                    locationId: slot.locationId,
                },
                amount: dropInPrice,
                paymentMode: dropInMode,
                status: "pending_payment",
                // At the gym: paid on arrival, so the order lapses once the class is over.
                // By card: the seat is held only briefly while the member pays.
                expiresAt: dropInMode === "online"
                    ? new Date(Math.min(now.getTime() + ONLINE_HOLD_MINUTES * 60 * 1000, startAt.getTime()))
                    : slot.endAt,
                bookingId: booking._id,
                history: [orderHistory("pending_payment", { by: "member" })],
            });
            booking.orderId = order._id;
            await booking.save();
        } catch (error) {
            await SlotBooking.updateOne(
                { _id: booking._id },
                { $set: { status: "cancelled", active: false, cancelledAt: now, cancelledBy: "system" } }
            ).exec();
            await giveSeatBack();
            throw error;
        }
    }

    if (!seatHeld) {
        // Someone on the waitlist who booked an open seat directly leaves the queue.
        try {
            const { settleWaitingOnBooking } = require("./waitlist");
            await settleWaitingOnBooking({ slotId: slot._id, memberId: member._id, bookingId: booking._id, now });
        } catch { /* the queue place lapses when the class starts */ }
    }

    publishLive(tenant._id, {
        type: "app-booking",
        message: `${member.name || "A member"} booked ${session.name || "a class"}`,
        slotId: String(slot._id),
    });

    return { booking, order };
}

/**
 * Cancel an active booking. Members must cancel before the gym's cut-off;
 * staff can cancel any time. Releases the seat and cancels an unpaid drop-in order.
 */
async function cancelBooking({ bookingId, memberId = null, by = "member", userId = null, config = null, now = new Date() }) {
    if (!isValidId(bookingId)) throw new BookingError(404, "BOOKING_NOT_FOUND", "Booking not found.");
    const filter = { _id: bookingId, active: true };
    if (memberId) filter.memberId = memberId;
    const booking = await SlotBooking.findOne(filter).lean().exec();
    if (!booking) throw new BookingError(404, "BOOKING_NOT_FOUND", "This booking is no longer active.");

    if (await isOnSlotRoster(booking)) {
        // Checked in but the booking was never closed: close it now instead of cancelling.
        await markBookingAttended({ slotId: booking.slotId, memberId: booking.memberId, now });
        throw new BookingError(409, "ALREADY_CHECKED_IN", by === "member"
            ? "You are already checked in to this class."
            : "This member is already checked in to this class.");
    }

    if (by === "member") {
        // A paid class is refunded by the gym, so the member asks them.
        const paid = isPaidDropInBooking(booking) || (booking.orderId
            && await MemberOrder.exists({ _id: booking.orderId, status: { $in: ["paid", "fulfilled"] } }).exec());
        if (paid) {
            throw new BookingError(409, "PAID_BOOKING", "You already paid for this class. Please contact the gym to cancel it.");
        }
    }

    if (by === "member") {
        const cutoffHours = Number.isFinite(Number(config?.booking?.cancelCutoffHours))
            ? Number(config.booking.cancelCutoffHours)
            : 2;
        if (new Date(booking.startAt).getTime() - cutoffHours * HOUR_MS <= now.getTime()) {
            throw new BookingError(409, "TOO_LATE_TO_CANCEL", `Bookings can be cancelled up to ${cutoffHours} hours before the class. Please contact the gym.`, { cancelCutoffHours: cutoffHours });
        }
    }

    const updated = await SlotBooking.findOneAndUpdate(
        { _id: booking._id, active: true },
        {
            $set: {
                status: "cancelled",
                active: false,
                cancelledAt: now,
                cancelledBy: by,
                cancelledByUser: userId || null,
            },
        },
        { new: true }
    ).exec();
    if (!updated) throw new BookingError(404, "BOOKING_NOT_FOUND", "This booking is no longer active.");
    await releaseSeatAndPromote(booking.slotId);
    if (by !== "member") push.notifyMember(booking.memberId, "booking_cancelled_by_gym", { item: booking.sessionName || "" });

    if (booking.orderId) {
        await MemberOrder.updateOne(
            { _id: booking.orderId, status: "pending_payment" },
            {
                $set: { status: "cancelled" },
                $push: { history: orderHistory("cancelled", { by, userId, note: "Booking cancelled" }) },
            }
        ).exec();
    }
    return updated;
}

/**
 * The member's active booking for a class they are checking in to around `now`
 * (from when check-in opens until an hour after it ends), or null.
 */
async function findBookingForCheckIn({ memberId, sessionId, slotId = null, now = new Date() }) {
    const filter = { memberId, active: true };
    if (slotId && isValidId(slotId)) filter.slotId = slotId;
    else {
        filter.sessionId = sessionId;
        filter.startAt = { $lte: new Date(now.getTime() + STAFF_OPENS_BEFORE_MS) };
        filter.endAt = { $gte: new Date(now.getTime() - HOUR_MS) };
    }
    return SlotBooking.findOne(filter).sort({ startAt: 1 }).lean().exec();
}

/**
 * The person checked in to a slot they had booked: mark the booking attended
 * and hand its seat to the attendee row. Returns the booking, or null if none.
 */
async function markBookingAttended({ slotId, memberId, now = new Date() }) {
    if (!slotId || !memberId) return null;
    const booking = await SlotBooking.findOneAndUpdate(
        { slotId, memberId, active: true },
        { $set: { status: "attended", active: false, attendedAt: now } },
        { new: true }
    ).exec();
    if (booking) await releaseSeat(slotId);
    // A waitlist place ends at check-in; a held seat passes to the attendee row.
    try {
        const { settleWaitlistOnCheckIn } = require("./waitlist");
        await settleWaitlistOnCheckIn({ slotId, memberId, now });
    } catch { /* an unsettled hold lapses at its expiry */ }
    return booking || null;
}

/**
 * The member's paid drop-in booking on this slot (paid at the desk or by card),
 * with the DropIn that payment recorded; null when there is none.
 */
async function findPrepaidDropIn({ slotId, memberId }) {
    if (!slotId || !memberId) return null;
    const booking = await SlotBooking.findOne({ slotId, memberId, active: true }).lean().exec();
    if (!isPaidDropInBooking(booking)) return null;
    const dropIn = await DropIn.findOne({ kind: "session", slotId, memberId }).sort({ createdAt: -1 }).select("_id").lean().exec();
    return { booking, dropInId: dropIn?._id || null };
}

/**
 * The desk is taking a drop-in payment before check-in: confirm the member's
 * booking (or make one, taking a seat). Never checks them in.
 * Returns { orderId, undo }; call undo if the sale cannot be recorded.
 */
async function secureDeskPaidSeat({ slot, member, sessionName = "", now = new Date() }) {
    const own = { slotId: slot._id, memberId: member._id, active: true };
    const before = await SlotBooking.findOneAndUpdate(
        { ...own, $or: [{ status: "reserved" }, { coveredBy: "package" }] },
        { $set: { status: "confirmed", coveredBy: "drop_in" } },
        { new: false }
    ).lean().exec();
    if (before) {
        return {
            orderId: before.orderId || null,
            undo: () => SlotBooking.updateOne(
                { _id: before._id, active: true },
                { $set: { status: before.status, coveredBy: before.coveredBy } }
            ).exec(),
        };
    }

    // A seat held from the waitlist is already counted on the slot: take it over.
    const hold = await WaitlistEntry.findOneAndUpdate(
        { slotId: slot._id, memberId: member._id, status: "NOTIFIED", reservationExpiresAt: { $gt: now } },
        { $set: { status: "BOOKED", closedAt: now } }
    ).lean().exec();
    if (!hold && !(await takeSeat(slot._id))) {
        throw new BookingError(409, "SLOT_FULL", "This slot has no remaining spots");
    }
    const giveSeatBack = () => (hold
        ? WaitlistEntry.updateOne({ _id: hold._id, status: "BOOKED" }, { $set: { status: "NOTIFIED", closedAt: null } }).exec()
        : releaseSeat(slot._id));
    let booking;
    try {
        booking = await SlotBooking.create({
            slotId: slot._id,
            sessionId: slot.sessionId,
            locationId: slot.locationId,
            startAt: slot.startAt,
            endAt: slot.endAt,
            sessionName,
            memberId: member._id,
            memberName: member.name || "",
            viewer: member.isMember === false ? "guest" : "member",
            status: "confirmed",
            coveredBy: "drop_in",
        });
    } catch (error) {
        await giveSeatBack();
        if (error?.code === 11000) throw new BookingError(409, "ALREADY_PAID", "This member already has a place in this class");
        throw error;
    }
    if (!hold) {
        try {
            const { settleWaitingOnBooking } = require("./waitlist");
            await settleWaitingOnBooking({ slotId: slot._id, memberId: member._id, bookingId: booking._id, now });
        } catch { /* the queue place lapses when the class starts */ }
    }
    return {
        orderId: null,
        undo: async () => {
            await SlotBooking.deleteOne({ _id: booking._id }).exec();
            await giveSeatBack();
        },
    };
}

/**
 * True when this member already holds a counted seat on the slot: an active
 * booking, or a waitlist hold (NOTIFIED) that has not run out.
 */
async function hasActiveBooking({ slotId, memberId, now = new Date() }) {
    if (!slotId || !memberId) return false;
    if (await SlotBooking.exists({ slotId, memberId, active: true }).exec()) return true;
    const { hasWaitlistHold } = require("./waitlist");
    return hasWaitlistHold({ slotId, memberId, now });
}

/** Links to the photos of these bookings' classes, by class id. Only classes the app may show pictures for. */
async function classPhotos(tenant, bookings) {
    if (!bookings.length) return new Map();
    const gymLook = scheduleLook(tenant?.settings?.memberApp);
    const sessions = await Session.find({ _id: { $in: bookings.map((b) => b.sessionId) }, imageKey: { $ne: null } })
        .select("imageKey appPictures")
        .lean()
        .exec();
    return new Map(await Promise.all(sessions
        .filter((s) => classLook(s, gymLook) === "pictures")
        .map(async (s) => [String(s._id), await signedImageUrl(tenant?._id, s.imageKey)])));
}

/** Upcoming active bookings plus the latest past ones, newest first for the past. */
async function listMemberBookings({ tenant, memberId, showPrices = true, now = new Date(), pastLimit = 20 }) {
    const [upcoming, past] = await Promise.all([
        SlotBooking.find({ memberId, active: true, endAt: { $gte: now } }).sort({ startAt: 1 }).limit(50).lean().exec(),
        SlotBooking.find({ memberId, $or: [{ active: false }, { endAt: { $lt: now } }] })
            .sort({ startAt: -1 })
            .limit(pastLimit)
            .lean()
            .exec(),
    ]);
    const orderIds = [...upcoming, ...past].map((b) => b.orderId).filter(Boolean);
    const [orders, photos] = await Promise.all([
        orderIds.length
            ? MemberOrder.find({ _id: { $in: orderIds } }).select("orderNo status amount paymentMode").lean().exec()
            : [],
        classPhotos(tenant, upcoming),
    ]);
    const byId = new Map(orders.map((o) => [String(o._id), o]));
    // On the roster but not closed yet: show "attended", never something to cancel.
    const attended = upcoming.length
        ? await SessionSlot.find({ _id: { $in: upcoming.map((b) => b.slotId) }, "attendees.memberId": memberId }).select("_id").lean().exec()
        : [];
    const attendedIds = new Set(attended.map((s) => String(s._id)));
    for (const b of upcoming) if (attendedIds.has(String(b.slotId))) b.status = "attended";
    const view = (b) => bookingView(b, { order: b.orderId ? byId.get(String(b.orderId)) : null, showPrices });
    return {
        upcoming: upcoming.map((b) => ({ ...view(b), image: photos.get(String(b.sessionId)) || null })),
        past: past.map(view),
    };
}

/**
 * Staff cancelled a class: cancel every active booking on it (and their unpaid
 * drop-in orders). The seat count is reset since the class will not run.
 * Returns how many bookings were cancelled.
 */
async function closeWaitlistForCancelledSlot(slotId, now) {
    try {
        const { cancelWaitlistForSlot } = require("./waitlist");
        await cancelWaitlistForSlot({ slotId, now });
    } catch { /* entries of a cancelled class are never promoted; they lapse at its start */ }
}

async function cancelBookingsForSlot({ slotId, userId = null, now = new Date() }) {
    const active = await SlotBooking.find({ slotId, active: true }).select("_id orderId memberId sessionName").lean().exec();
    if (!active.length) {
        // Waitlist holds count on bookedCount too: the class will not run.
        await SessionSlot.updateOne({ _id: slotId }, { $set: { bookedCount: 0 } }).exec();
        await closeWaitlistForCancelledSlot(slotId, now);
        return 0;
    }
    await SlotBooking.updateMany(
        { slotId, active: true },
        { $set: { status: "cancelled", active: false, cancelledAt: now, cancelledBy: "staff", cancelledByUser: userId || null } }
    ).exec();
    const orderIds = active.map((b) => b.orderId).filter(Boolean);
    if (orderIds.length) {
        await MemberOrder.updateMany(
            { _id: { $in: orderIds }, status: "pending_payment" },
            {
                $set: { status: "cancelled" },
                $push: { history: orderHistory("cancelled", { by: "staff", userId, note: "Class cancelled" }) },
            }
        ).exec();
    }
    await SessionSlot.updateOne({ _id: slotId }, { $set: { bookedCount: 0 } }).exec();
    await closeWaitlistForCancelledSlot(slotId, now);
    push.notifyMembers(active.map((b) => b.memberId), "booking_cancelled_by_gym", { item: active[0]?.sessionName || "" });
    return active.length;
}

/**
 * Close bookings for classes that ended without a check-in (no_show) and
 * release their seats. Runs inside one tenant's context.
 */
async function expireEndedBookings(now = new Date()) {
    const stale = await SlotBooking.find({
        active: true,
        endAt: { $lt: now },
        // The desk can check people in after the class; a paid drop-in needs its booking for that.
        $or: [
            { coveredBy: { $ne: "drop_in" } },
            { status: { $ne: "confirmed" } },
            { endAt: { $lt: new Date(now.getTime() - STAFF_CLOSES_AFTER_MS) } },
        ],
    })
        .select("_id slotId memberId orderId")
        .limit(1000)
        .lean()
        .exec();
    let closed = 0;
    for (const booking of stale) {
        // Checked in but never closed: they attended, they did not miss it.
        const status = await isOnSlotRoster(booking) ? { status: "attended", attendedAt: now } : { status: "no_show" };
        const res = await SlotBooking.updateOne(
            { _id: booking._id, active: true },
            { $set: { ...status, active: false } }
        ).exec();
        if (res.modifiedCount !== 1) continue;
        closed += 1;
        await releaseSeat(booking.slotId);
    }
    return closed;
}

module.exports = {
    bookingWindowDays,
    PT_WINDOW_FIELDS,
    BookingError,
    findCoveringSubscription,
    sessionDropInPrice,
    canBuyDropIns,
    dropInPaymentModes,
    findPrepaidDropIn,
    isPaidDropInBooking,
    isOnSlotRoster,
    secureDeskPaidSeat,
    takeSeat,
    releaseSeat,
    releaseSeatAndPromote,
    promoteWaitlist,
    bookingView,
    bookSlot,
    cancelBooking,
    findBookingForCheckIn,
    markBookingAttended,
    hasActiveBooking,
    listMemberBookings,
    cancelBookingsForSlot,
    expireEndedBookings,
};
