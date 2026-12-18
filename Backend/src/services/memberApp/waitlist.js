/**
 * Class waitlist for full scheduled classes (SessionSlot).
 *
 * Members (or reception, for a member) join the queue of a full class. When a
 * seat opens on a class more than an hour away, processWaitlist takes that seat
 * for the next member in line (bookedCount, the same atomic $inc as a booking)
 * and holds it for them for a short window: they are NOTIFIED and get a push.
 * They claim it from the app before the hold runs out (it becomes a normal
 * SlotBooking that keeps the same seat), or the hold expires and the seat goes
 * to the next member. Within the last hour before the class there are no more
 * holds: any seat that opens is free for anyone to book.
 *
 * Everything here runs inside one gym's tenant context.
 */
const mongoose = require("mongoose");
const SessionSlot = require("../../models/SessionSlot");
const Session = require("../../models/Session");
const SlotBooking = require("../../models/SlotBooking");
const Member = require("../../models/Member");
const WaitlistEntry = require("../../models/WaitlistEntry");
const { ACTIVE_WAITLIST_STATUSES } = require("../../models/WaitlistEntry");
const { getTenantId } = require("../../context/tenantContext");
const { publishLive } = require("../../utils/liveEvents");
const logger = require("../../utils/logger");
const push = require("../push/memberPush");
const booking = require("./booking");

const { BookingError } = booking;

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
/** No holds inside the last hour before a class: open seats are for anyone. */
const WAITLIST_CUTOFF_MS = HOUR_MS;
const MIN_HOLD_MS = 5 * MINUTE_MS;
const MAX_HOLD_NEAR_MS = 45 * MINUTE_MS;
const MAX_HOLD_FAR_MS = 120 * MINUTE_MS;
/** Classes further away than this get the longer maximum hold. */
const FAR_THRESHOLD_MS = 6 * HOUR_MS;

const isValidId = (value) => mongoose.Types.ObjectId.isValid(String(value || ""));

function freeSeats(slot) {
    const taken = (slot.attendees || []).length + (Number(slot.bookedCount) || 0);
    return Math.max(0, (Number(slot.capacity) || 0) - taken);
}

/**
 * How long a seat is held for the member being notified.
 * The time left before the cutoff is shared by everyone still waiting, so each
 * of them can get a turn; the result is clamped between 5 minutes and
 * 45 minutes (class within 6 hours) or 120 minutes (class further away).
 *
 * @param {number} remainingMs   time until the class starts
 * @param {number} eligibleCount members waiting, the one being notified included
 */
function computeHoldWindowMs(remainingMs, eligibleCount = 1) {
    const max = remainingMs > FAR_THRESHOLD_MS ? MAX_HOLD_FAR_MS : MAX_HOLD_NEAR_MS;
    const share = Math.max(0, remainingMs - WAITLIST_CUTOFF_MS) / Math.max(1, Number(eligibleCount) || 1);
    return Math.round(Math.min(max, Math.max(MIN_HOLD_MS, share)));
}

async function loadSlot(slotId) {
    if (!isValidId(slotId)) return null;
    return SessionSlot.findById(slotId)
        .select("sessionId locationId startAt endAt capacity status attendees.memberId bookedCount")
        .lean()
        .exec();
}

/** The member's place among those still waiting (1 = next), or null. */
async function waitingRank(entry) {
    if (!entry || entry.status !== "WAITING") return null;
    const ahead = await WaitlistEntry.countDocuments({
        slotId: entry.slotId,
        status: "WAITING",
        $or: [
            { position: { $lt: entry.position } },
            { position: entry.position, joinedAt: { $lt: entry.joinedAt } },
        ],
    }).exec();
    return ahead + 1;
}

function entryView(entry, { rank = null } = {}) {
    if (!entry) return null;
    return {
        id: String(entry._id),
        slotId: String(entry.slotId),
        sessionId: String(entry.sessionId),
        locationId: String(entry.locationId),
        memberId: String(entry.memberId),
        memberName: entry.memberName || "",
        startAt: entry.startAt,
        status: entry.status,
        position: rank,
        joinedAt: entry.joinedAt,
        notifiedAt: entry.notifiedAt || null,
        reservationExpiresAt: entry.reservationExpiresAt || null,
        isManual: Boolean(entry.isManual),
    };
}

/**
 * Put a member in the queue of a full class.
 * Self-joins (isManual false) also respect the gym's booking window.
 */
async function joinWaitlist({ tenant = null, member, slotId, isManual = false, addedBy = null, config = null, now = new Date() }) {
    if (!member?._id) throw new BookingError(404, "MEMBER_NOT_FOUND", "Member not found.");
    if (member.isBlocked) throw new BookingError(403, "MEMBER_BLOCKED", "This account is on hold. Please ask reception.");
    const slot = await loadSlot(slotId);
    if (!slot || slot.status !== "scheduled") {
        throw new BookingError(404, "SLOT_NOT_FOUND", "This class is no longer on the schedule.");
    }
    const startAt = new Date(slot.startAt);
    if (startAt <= now) throw new BookingError(409, "SLOT_STARTED", "This class has already started.");
    if (startAt.getTime() - now.getTime() <= WAITLIST_CUTOFF_MS) {
        throw new BookingError(409, "WAITLIST_CLOSED", "The waitlist closes an hour before the class.");
    }
    if (!isManual) {
        const windowDays = booking.bookingWindowDays(config, member, now);
        if (startAt.getTime() > now.getTime() + windowDays * 24 * HOUR_MS) {
            throw new BookingError(409, "OUTSIDE_BOOKING_WINDOW", `You can book up to ${windowDays} days ahead.`, { windowDays });
        }
    }
    if (freeSeats(slot) > 0) {
        throw new BookingError(409, "SLOTS_AVAILABLE", "This class still has places. Book it instead.");
    }
    const memberId = String(member._id);
    if ((slot.attendees || []).some((a) => String(a.memberId) === memberId)) {
        throw new BookingError(409, "ALREADY_BOOKED", "Already on this class.");
    }
    if (await SlotBooking.exists({ slotId: slot._id, memberId: member._id, active: true }).exec()) {
        throw new BookingError(409, "ALREADY_BOOKED", "Already on this class.");
    }
    if (await WaitlistEntry.exists({ slotId: slot._id, memberId: member._id, status: { $in: ACTIVE_WAITLIST_STATUSES } }).exec()) {
        throw new BookingError(409, "ALREADY_WAITLISTED", "Already on the waitlist for this class.");
    }

    const last = await WaitlistEntry.findOne({ slotId: slot._id }).sort({ position: -1 }).select("position").lean().exec();
    let entry;
    try {
        entry = await WaitlistEntry.create({
            slotId: slot._id,
            sessionId: slot.sessionId,
            locationId: slot.locationId,
            startAt: slot.startAt,
            memberId: member._id,
            memberName: member.name || "",
            position: (Number(last?.position) || 0) + 1,
            status: "WAITING",
            joinedAt: now,
            isManual: Boolean(isManual),
            addedBy: isManual ? addedBy || null : null,
        });
    } catch (error) {
        if (error?.code === 11000) throw new BookingError(409, "ALREADY_WAITLISTED", "Already on the waitlist for this class.");
        throw error;
    }
    const tenantId = tenant?._id || getTenantId();
    if (tenantId) {
        publishLive(tenantId, {
            type: "waitlist-joined",
            message: `${member.name || "A member"} joined the waitlist`,
            slotId: String(slot._id),
        });
    }
    return { entry, position: await waitingRank(entry) };
}

/**
 * Close an active entry (member leaves, or staff removes it). A NOTIFIED entry
 * holds a seat: it is released and offered to the next member.
 */
async function closeEntry(entry, { status = "CANCELLED", now = new Date() } = {}) {
    const wasHolding = entry.status === "NOTIFIED";
    const closed = await WaitlistEntry.findOneAndUpdate(
        { _id: entry._id, status: entry.status },
        { $set: { status, closedAt: now } },
        { new: true }
    ).exec();
    if (!closed) return null;
    if (wasHolding) {
        await booking.releaseSeat(entry.slotId);
        await processWaitlistSafely(entry.slotId, { now });
    }
    return closed;
}

async function leaveWaitlist({ memberId, slotId, now = new Date() }) {
    if (!isValidId(slotId)) throw new BookingError(404, "WAITLIST_NOT_FOUND", "You are not on this waitlist.");
    const entry = await WaitlistEntry.findOne({ slotId, memberId, status: { $in: ACTIVE_WAITLIST_STATUSES } }).lean().exec();
    if (!entry) throw new BookingError(404, "WAITLIST_NOT_FOUND", "You are not on this waitlist.");
    const closed = await closeEntry(entry, { now });
    if (!closed) throw new BookingError(409, "WAITLIST_CHANGED", "Your waitlist place just changed. Refresh and try again.");
    return closed;
}

/** Staff removes an entry from a class's waitlist. */
async function removeWaitlistEntry({ slotId, entryId, now = new Date() }) {
    if (!isValidId(entryId) || !isValidId(slotId)) throw new BookingError(404, "WAITLIST_NOT_FOUND", "Waitlist entry not found.");
    const entry = await WaitlistEntry.findOne({ _id: entryId, slotId, status: { $in: ACTIVE_WAITLIST_STATUSES } }).lean().exec();
    if (!entry) throw new BookingError(404, "WAITLIST_NOT_FOUND", "Waitlist entry not found.");
    const closed = await closeEntry(entry, { now });
    if (!closed) throw new BookingError(409, "WAITLIST_CHANGED", "This entry just changed. Refresh and try again.");
    return closed;
}

/**
 * Hold a taken seat for `entry` (already NOTIFIED), push the member and, for
 * a manual entry with no package that covers the class, alert reception.
 */
async function announceHold(entry, slot, { now }) {
    const session = await Session.findById(slot.sessionId).select("name categoryId").lean().exec();
    const minutes = Math.max(1, Math.round((new Date(entry.reservationExpiresAt).getTime() - now.getTime()) / MINUTE_MS));
    push.notifyMember(entry.memberId, "waitlist_spot_available", {
        item: session?.name || "",
        minutes,
        slotId: slot._id,
    });
    if (!entry.isManual) return;
    const member = await Member.findById(entry.memberId).select("name phone status isBlocked subscriptions").lean().exec();
    const covering = member
        ? booking.findCoveringSubscription(member, {
            sessionId: slot.sessionId,
            categoryId: session?.categoryId || null,
            at: slot.startAt,
            locationId: slot.locationId,
        })
        : null;
    if (covering) return;
    const tenantId = getTenantId();
    if (!tenantId) return;
    publishLive(tenantId, {
        type: "waitlist-manual-no-package",
        message: `${entry.memberName || member?.name || "A member"} has a held spot in ${session?.name || "a class"} but no active package. Contact them before the hold ends.`,
        slotId: String(slot._id),
        entryId: String(entry._id),
        memberId: String(entry.memberId),
        memberName: entry.memberName || member?.name || "",
        phone: member?.phone || "",
        reservationExpiresAt: entry.reservationExpiresAt,
    });
}

/**
 * Offer every open seat of a class to the next members in line.
 * Stops when the class is not scheduled, has no open seat, starts within the
 * hour, or nobody is waiting. Returns the entries that were notified.
 */
async function processWaitlist(slotId, { now = new Date() } = {}) {
    const notified = [];
    // Bounded: a class never has more seats than its capacity (max 500).
    for (let guard = 0; guard < 500; guard += 1) {
        const slot = await loadSlot(slotId);
        if (!slot || slot.status !== "scheduled") break;
        const remainingMs = new Date(slot.startAt).getTime() - now.getTime();
        if (remainingMs <= WAITLIST_CUTOFF_MS) break;
        if (freeSeats(slot) <= 0) break;

        const eligibleCount = await WaitlistEntry.countDocuments({ slotId: slot._id, status: "WAITING" }).exec();
        if (!eligibleCount) break;

        // Take the seat first so nobody else books it while it is held.
        if (!(await booking.takeSeat(slot._id))) break;

        const holdMs = computeHoldWindowMs(remainingMs, eligibleCount);
        const entry = await WaitlistEntry.findOneAndUpdate(
            { slotId: slot._id, status: "WAITING" },
            { $set: { status: "NOTIFIED", notifiedAt: now, reservationExpiresAt: new Date(now.getTime() + holdMs) } },
            { new: true, sort: { position: 1, joinedAt: 1 } }
        ).exec();
        if (!entry) {
            await booking.releaseSeat(slot._id);
            break;
        }
        notified.push(entry);
        try {
            await announceHold(entry, slot, { now });
        } catch (error) {
            logger.warn("member_app", "Waitlist hold announcement failed", { slotId: String(slot._id), error: error.message });
        }
    }
    return notified;
}

/** processWaitlist that never throws: seat releases call it best-effort. */
async function processWaitlistSafely(slotId, options = {}) {
    try {
        return await processWaitlist(slotId, options);
    } catch (error) {
        logger.warn("member_app", "Waitlist promotion failed", { slotId: String(slotId), error: error.message });
        return [];
    }
}

/**
 * A NOTIFIED member books their held seat. The hold's seat becomes the
 * booking's seat (bookedCount is not counted twice). If booking fails the
 * member keeps the hold until it expires.
 */
async function claimWaitlistSpot({ tenant, member, viewer = "member", config, slotId, paymentMode = null, now = new Date() }) {
    if (!isValidId(slotId)) throw new BookingError(404, "WAITLIST_NOT_FOUND", "You are not on this waitlist.");
    const claimed = await WaitlistEntry.findOneAndUpdate(
        { slotId, memberId: member._id, status: "NOTIFIED", reservationExpiresAt: { $gt: now } },
        { $set: { status: "BOOKED", closedAt: now } },
        { new: true }
    ).exec();
    if (!claimed) {
        const stale = await WaitlistEntry.findOne({ slotId, memberId: member._id, status: "NOTIFIED" }).lean().exec();
        if (stale) throw new BookingError(409, "HOLD_EXPIRED", "Your held spot has expired.");
        throw new BookingError(404, "WAITLIST_NOT_FOUND", "There is no spot held for you in this class.");
    }
    let result;
    try {
        result = await booking.bookSlot({ tenant, member, viewer, config, slotId, paymentMode, now, seatHeld: true });
    } catch (error) {
        // Give the hold back; the expiry job ends it on time if it is not claimed.
        await WaitlistEntry.updateOne(
            { _id: claimed._id, status: "BOOKED" },
            { $set: { status: "NOTIFIED", closedAt: null } }
        ).exec();
        throw error;
    }
    await WaitlistEntry.updateOne({ _id: claimed._id }, { $set: { bookingId: result.booking._id } }).exec();
    return { ...result, entry: claimed };
}

/** True when the member holds a NOTIFIED seat on this class (counted on bookedCount). */
async function hasWaitlistHold({ slotId, memberId, now = new Date() }) {
    if (!isValidId(slotId) || !memberId) return false;
    return Boolean(await WaitlistEntry.exists({
        slotId, memberId, status: "NOTIFIED", reservationExpiresAt: { $gt: now },
    }).exec());
}

/**
 * The member was checked in at the desk: close any waitlist entry for this
 * class, and if it held a seat, hand that seat to the attendee row.
 */
async function settleWaitlistOnCheckIn({ slotId, memberId, now = new Date() }) {
    if (!slotId || !memberId) return null;
    const entry = await WaitlistEntry.findOneAndUpdate(
        { slotId, memberId, status: { $in: ACTIVE_WAITLIST_STATUSES } },
        { $set: { status: "BOOKED", closedAt: now } }
    ).exec();
    if (entry?.status === "NOTIFIED") await booking.releaseSeat(slotId);
    return entry;
}

/** The member booked the class normally (seats were open): their queue place is done. */
async function settleWaitingOnBooking({ slotId, memberId, bookingId = null, now = new Date() }) {
    return WaitlistEntry.updateOne(
        { slotId, memberId, status: "WAITING" },
        { $set: { status: "BOOKED", bookingId, closedAt: now } }
    ).exec();
}

/**
 * Staff move one entry to the front and hold a seat for it now, out of turn
 * and even inside the last hour. Needs an open seat (raise the capacity first).
 */
async function promoteWaitlistEntry({ slotId, entryId, now = new Date() }) {
    if (!isValidId(entryId) || !isValidId(slotId)) throw new BookingError(404, "WAITLIST_NOT_FOUND", "Waitlist entry not found.");
    const entry = await WaitlistEntry.findOne({ _id: entryId, slotId }).lean().exec();
    if (!entry || !ACTIVE_WAITLIST_STATUSES.includes(entry.status)) {
        throw new BookingError(404, "WAITLIST_NOT_FOUND", "Waitlist entry not found.");
    }
    if (entry.status === "NOTIFIED") throw new BookingError(409, "ALREADY_NOTIFIED", "A spot is already held for this member.");
    const slot = await loadSlot(slotId);
    if (!slot || slot.status !== "scheduled") throw new BookingError(404, "SLOT_NOT_FOUND", "This class is no longer on the schedule.");
    const remainingMs = new Date(slot.startAt).getTime() - now.getTime();
    if (remainingMs <= 0) throw new BookingError(409, "SLOT_STARTED", "This class has already started.");
    if (!(await booking.takeSeat(slot._id))) {
        throw new BookingError(409, "SLOT_FULL", "The class is full. Raise its capacity or free a seat first.");
    }
    const holdMs = Math.min(computeHoldWindowMs(remainingMs, 1), Math.max(MIN_HOLD_MS, remainingMs));
    const promoted = await WaitlistEntry.findOneAndUpdate(
        { _id: entry._id, status: "WAITING" },
        { $set: { status: "NOTIFIED", notifiedAt: now, reservationExpiresAt: new Date(now.getTime() + holdMs) } },
        { new: true }
    ).exec();
    if (!promoted) {
        await booking.releaseSeat(slot._id);
        throw new BookingError(409, "WAITLIST_CHANGED", "This entry just changed. Refresh and try again.");
    }
    try {
        await announceHold(promoted, slot, { now });
    } catch (error) {
        logger.warn("member_app", "Waitlist hold announcement failed", { slotId: String(slot._id), error: error.message });
    }
    return promoted;
}

/**
 * Scheduled pass (inside one tenant's context): end holds that ran out and
 * offer their seats onward; close entries of classes that started.
 */
async function expireWaitlistHolds(now = new Date()) {
    const due = await WaitlistEntry.find({ status: "NOTIFIED", reservationExpiresAt: { $lte: now } })
        .select("_id slotId")
        .limit(1000)
        .lean()
        .exec();
    let expired = 0;
    const slots = new Set();
    for (const row of due) {
        const res = await WaitlistEntry.updateOne(
            { _id: row._id, status: "NOTIFIED", reservationExpiresAt: { $lte: now } },
            { $set: { status: "EXPIRED", closedAt: now } }
        ).exec();
        if (res.modifiedCount !== 1) continue;
        expired += 1;
        await booking.releaseSeat(row.slotId);
        slots.add(String(row.slotId));
    }
    for (const slotId of slots) await processWaitlistSafely(slotId, { now });

    const started = await WaitlistEntry.updateMany(
        { status: "WAITING", startAt: { $lte: now } },
        { $set: { status: "EXPIRED", closedAt: now } }
    ).exec();
    return { expired, closed: started.modifiedCount || 0 };
}

/** Staff cancelled the class: everyone on its waitlist is off it (held seats go with the class). */
async function cancelWaitlistForSlot({ slotId, now = new Date() }) {
    const res = await WaitlistEntry.updateMany(
        { slotId, status: { $in: ACTIVE_WAITLIST_STATUSES } },
        { $set: { status: "CANCELLED", closedAt: now } }
    ).exec();
    return res.modifiedCount || 0;
}

/** The member's active entries for classes still ahead, with their place in line. */
async function listMemberWaitlist({ memberId, now = new Date() }) {
    const rows = await WaitlistEntry.find({ memberId, status: { $in: ACTIVE_WAITLIST_STATUSES }, startAt: { $gt: now } })
        .sort({ startAt: 1 })
        .limit(50)
        .lean()
        .exec();
    const sessionIds = [...new Set(rows.map((r) => String(r.sessionId)))];
    const sessions = sessionIds.length
        ? await Session.find({ _id: { $in: sessionIds } }).select("name").lean().exec()
        : [];
    const names = new Map(sessions.map((s) => [String(s._id), s.name || ""]));
    return Promise.all(rows.map(async (row) => ({
        ...entryView(row, { rank: await waitingRank(row) }),
        name: names.get(String(row.sessionId)) || "",
    })));
}

/** A class's active queue for staff: holds first, then waiting members in order. */
async function listSlotWaitlist({ slotId }) {
    if (!isValidId(slotId)) return [];
    const rows = await WaitlistEntry.find({ slotId, status: { $in: ACTIVE_WAITLIST_STATUSES } })
        .sort({ position: 1, joinedAt: 1 })
        .limit(500)
        .lean()
        .exec();
    const memberIds = rows.map((r) => r.memberId);
    const members = memberIds.length
        ? await Member.find({ _id: { $in: memberIds } }).select("name phone systemId status isBlocked subscriptions").lean().exec()
        : [];
    const byId = new Map(members.map((m) => [String(m._id), m]));
    const slot = await loadSlot(slotId);
    const session = slot ? await Session.findById(slot.sessionId).select("categoryId").lean().exec() : null;
    let rank = 0;
    const ordered = [...rows.filter((r) => r.status === "NOTIFIED"), ...rows.filter((r) => r.status === "WAITING")];
    return ordered.map((row) => {
        const member = byId.get(String(row.memberId));
        const covered = member && slot
            ? Boolean(booking.findCoveringSubscription(member, {
                sessionId: slot.sessionId,
                categoryId: session?.categoryId || null,
                at: slot.startAt,
                locationId: slot.locationId,
            }))
            : false;
        if (row.status === "WAITING") rank += 1;
        return {
            ...entryView(row, { rank: row.status === "WAITING" ? rank : null }),
            memberName: member?.name || row.memberName || "",
            phone: member?.phone || "",
            systemId: member?.systemId ?? null,
            hasActivePackage: covered,
        };
    });
}

/**
 * For the app schedule: queue sizes per class and the viewer's own entries.
 * Returns { counts: Map<slotId, number>, mine: Map<slotId, view> }.
 */
async function waitlistForSlots({ slotIds, memberId = null }) {
    const counts = new Map();
    const mine = new Map();
    if (!slotIds.length) return { counts, mine };
    const ids = slotIds.map((id) => new mongoose.Types.ObjectId(String(id)));
    const grouped = await WaitlistEntry.aggregate([
        { $match: { slotId: { $in: ids }, status: "WAITING" } },
        { $group: { _id: "$slotId", n: { $sum: 1 } } },
    ]).exec();
    for (const g of grouped) counts.set(String(g._id), g.n);
    if (memberId) {
        const rows = await WaitlistEntry.find({ slotId: { $in: ids }, memberId, status: { $in: ACTIVE_WAITLIST_STATUSES } })
            .lean()
            .exec();
        for (const row of rows) mine.set(String(row.slotId), entryView(row, { rank: await waitingRank(row) }));
    }
    return { counts, mine };
}

module.exports = {
    WAITLIST_CUTOFF_MS,
    MIN_HOLD_MS,
    MAX_HOLD_NEAR_MS,
    MAX_HOLD_FAR_MS,
    computeHoldWindowMs,
    entryView,
    joinWaitlist,
    leaveWaitlist,
    removeWaitlistEntry,
    processWaitlist,
    processWaitlistSafely,
    claimWaitlistSpot,
    hasWaitlistHold,
    settleWaitlistOnCheckIn,
    settleWaitingOnBooking,
    promoteWaitlistEntry,
    expireWaitlistHolds,
    cancelWaitlistForSlot,
    listMemberWaitlist,
    listSlotWaitlist,
    waitlistForSlots,
};
