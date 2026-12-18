/**
 * PT 1:1 booking (owner answers 2026-12-17/18). A coach offers times (PtSlot); a member with active PT books one of
 * their own coach's times in the app. Booking only holds the time: the session is used when the member checks in at
 * the desk (markAttended), or when the coach marks a late cancel or no-show as used (useBookedSession). The member
 * never sees how many places a time has, only whether it can be booked.
 */
const mongoose = require("mongoose");
const Member = require("../../models/Member");
const PtBooking = require("../../models/PtBooking");
const PtSlot = require("../../models/PtSlot");
const User = require("../../models/User");
const push = require("../push/memberPush");
const logger = require("../../utils/logger");
const { ptSessionStamp } = require("../payroll/ptSessionValue");
const { addLocalDays } = require("../bi/time");
const { dayKey, zonedMidnightUtc, CAIRO_ZONE } = require("../../utils/revenueUtils");
const { runWithTenant, runAsPlatform } = require("../../context/tenantContext");

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const MAX_REPEAT_WEEKS = 12;
const STAFF_ALL = new Set(["Head Coach", "Owner", "General Manager"]);
const DEFAULT_CUTOFF_HOURS = 12;

class PtBookingError extends Error {
    constructor(status, code, message) {
        super(message);
        this.status = status;
        this.code = code;
    }
}

const idOf = (v) => (v == null ? null : String(v._id || v));
const oid = (id, what = "id") => {
    if (!mongoose.isValidObjectId(id)) throw new PtBookingError(400, "BAD_ID", `Invalid ${what}.`);
    return new mongoose.Types.ObjectId(String(id));
};

/** A Coach handles only their own times; Head Coach, Owner and GM handle any coach's. */
function assertCanManage(user, coachId) {
    if (STAFF_ALL.has(user?.role)) return;
    if (user?.role === "Coach" && String(user.id) === String(coachId)) return;
    throw new PtBookingError(403, "PT_NOT_YOUR_SLOT", "You can only manage your own PT times.");
}

/** Start of the gym day (Cairo, as the desk counts PT sessions) and the next day. */
function dayBounds(key) {
    return { start: zonedMidnightUtc(key, CAIRO_ZONE), end: zonedMidnightUtc(addLocalDays(key, 1), CAIRO_ZONE) };
}

/** A date + "HH:mm" in Cairo time. */
function atLocal(key, hhmm) {
    const [h, m] = String(hhmm).split(":").map(Number);
    return new Date(zonedMidnightUtc(key, CAIRO_ZONE).getTime() + (h * 60 + m) * 60 * 1000);
}

// ── Desk rule, shared ────────────────────────────────────────────────────────

const MEMBER_FIELDS = "name current_couch couch_subscription_status PT_sessions used_PT_sessions PT_sessions_expDate isBlocked";

function sessionsLeft(member) {
    return Math.max(0, (Number(member?.PT_sessions) || 0) - (Number(member?.used_PT_sessions) || 0));
}

/** Why this member can't book now, or null. Same balance and expiry the desk checks at check-in. */
function bookingBlock(member, upcoming, now = new Date()) {
    if (!member || member.isBlocked) return "MEMBER_BLOCKED";
    if (member.couch_subscription_status !== "active" || !member.current_couch) return "PT_REQUIRED";
    if (member.PT_sessions_expDate && dayKey(new Date(member.PT_sessions_expDate)) < dayKey(now)) return "PT_REQUIRED";
    if (upcoming >= sessionsLeft(member)) return "NO_SESSIONS_LEFT";
    return null;
}

const BLOCK_MESSAGES = {
    MEMBER_BLOCKED: "Your account is on hold. Please ask reception.",
    PT_REQUIRED: "Booking is for members with an active PT package.",
    NO_SESSIONS_LEFT: "You have booked all your PT sessions. Use one before booking another.",
};

const upcomingCount = (memberId, now) =>
    PtBooking.countDocuments({ memberId, status: "booked", startAt: { $gte: dayBounds(dayKey(now)).start } }).exec();

// ── Staff ────────────────────────────────────────────────────────────────────

/** The coach's times from `from` (YYYY-MM-DD) for `days`, each with who booked. */
async function listSlots(user, { coachId, from, days = 7 }) {
    const coach = coachId || user.id;
    assertCanManage(user, coach);
    const start = dayBounds(from || dayKey()).start;
    const end = new Date(start.getTime() + Math.min(Math.max(Number(days) || 7, 1), 31) * DAY_MS);
    const slots = await PtSlot.find({ coachId: oid(coach, "coach"), startAt: { $gte: start, $lt: end } }).sort({ startAt: 1 }).lean().exec();
    const bookings = slots.length
        ? await PtBooking.find({ slotId: { $in: slots.map((s) => s._id) }, status: { $ne: "cancelled" } })
            .populate("memberId", "name systemId memberId")
            .lean()
            .exec()
        : [];
    const bySlot = new Map();
    for (const b of bookings) {
        const list = bySlot.get(String(b.slotId)) || [];
        list.push(staffBookingView(b));
        bySlot.set(String(b.slotId), list);
    }
    // For the page: whose times can be opened, and which of this coach's active PT clients can be added.
    const [coaches, clients] = await Promise.all([
        STAFF_ALL.has(user.role)
            ? User.find({ role: { $in: ["Coach", "Head Coach"] }, isBlocked: { $ne: true } }).select("name").sort({ name: 1 }).lean().exec()
            : [],
        Member.find({ current_couch: oid(coach, "coach"), couch_subscription_status: "active" }).select("name systemId").sort({ name: 1 }).limit(300).lean().exec(),
    ]);
    return {
        coachId: String(coach),
        coaches: coaches.map((c) => ({ id: String(c._id), name: c.name || "" })),
        clients: clients.map((m) => ({ id: String(m._id), name: m.name || "", systemId: m.systemId ?? null })),
        slots: slots.map((s) => ({ ...slotView(s), max: s.max, allowOverMax: Boolean(s.allowOverMax), bookings: bySlot.get(String(s._id)) || [] })),
    };
}

function slotView(s) {
    return { id: String(s._id), coachId: idOf(s.coachId), startAt: s.startAt, endAt: s.endAt, status: s.status, locationId: idOf(s.locationId) };
}

function staffBookingView(b) {
    const m = b.memberId && typeof b.memberId === "object" ? b.memberId : null;
    return {
        id: String(b._id),
        memberId: idOf(b.memberId),
        name: m?.name || "",
        systemId: m?.systemId ?? null,
        status: b.status,
        lateCancel: Boolean(b.lateCancel),
        bookedBy: b.bookedBy,
    };
}

/** New times: one date, or the same weekday and time for up to 12 weeks. */
async function createSlots(user, body, now = new Date()) {
    const coachId = body.coachId || user.id;
    assertCanManage(user, coachId);
    const coach = await User.findById(oid(coachId, "coach")).select("role").lean().exec();
    if (!coach || !["Coach", "Head Coach"].includes(coach.role)) throw new PtBookingError(404, "COACH_NOT_FOUND", "Coach not found.");
    const weeks = Math.min(Math.max(Number(body.repeatWeeks) || 1, 1), MAX_REPEAT_WEEKS);
    const docs = [];
    for (let w = 0; w < weeks; w++) {
        const startAt = atLocal(addLocalDays(body.date, w * 7), body.start);
        if (startAt <= now) continue;
        docs.push({
            coachId: coach._id,
            locationId: body.locationId ? oid(body.locationId, "branch") : null,
            startAt,
            endAt: new Date(startAt.getTime() + body.minutes * 60 * 1000),
            max: body.max ?? null,
            allowOverMax: Boolean(body.allowOverMax),
            createdBy: user.id,
        });
    }
    if (!docs.length) throw new PtBookingError(400, "PT_SLOT_IN_PAST", "Pick a time in the future.");
    const created = await PtSlot.insertMany(docs);
    return { created: created.length };
}

/** Close or reopen a time, or change its limit. Closing cancels its bookings and tells each member. */
async function updateSlot(user, slotId, body, now = new Date()) {
    const slot = await PtSlot.findById(oid(slotId, "time")).lean().exec();
    if (!slot) throw new PtBookingError(404, "PT_SLOT_NOT_FOUND", "This time is no longer there.");
    assertCanManage(user, slot.coachId);
    const set = {};
    if (body.status) set.status = body.status;
    if (body.max !== undefined) set.max = body.max;
    if (body.allowOverMax !== undefined) set.allowOverMax = body.allowOverMax;
    await PtSlot.updateOne({ _id: slot._id }, { $set: set }).exec();
    let cancelled = 0;
    if (body.status === "closed" && slot.status !== "closed") {
        const active = await PtBooking.find({ slotId: slot._id, status: "booked" }).select("memberId startAt").lean().exec();
        for (const b of active) {
            const res = await PtBooking.updateOne({ _id: b._id, status: "booked" }, { $set: { status: "cancelled", cancelledAt: now } }).exec();
            if (!res.modifiedCount) continue;
            cancelled += 1;
            await PtSlot.updateOne({ _id: slot._id, bookedCount: { $gt: 0 } }, { $inc: { bookedCount: -1 } }).exec();
            notify(b.memberId, "pt_booking_cancelled", { at: b.startAt });
        }
    }
    return { slot: slotView({ ...slot, ...set }), cancelled };
}

/** The coach adds one of their PT clients, also to a full time. */
async function addMember(user, slotId, memberId, now = new Date()) {
    const slot = await PtSlot.findById(oid(slotId, "time")).lean().exec();
    if (!slot || slot.status !== "open") throw new PtBookingError(404, "PT_SLOT_NOT_FOUND", "This time is closed or no longer there.");
    assertCanManage(user, slot.coachId);
    const member = await Member.findById(oid(memberId, "member")).select(MEMBER_FIELDS).lean().exec();
    if (!member) throw new PtBookingError(404, "MEMBER_NOT_FOUND", "Member not found.");
    if (String(member.current_couch) !== String(slot.coachId)) {
        throw new PtBookingError(409, "PT_NOT_THIS_COACH", "This member is linked to another coach.");
    }
    const booking = await placeBooking({ slot, member, by: "coach", now, ignoreMax: true });
    notify(member._id, "pt_booking_added", { at: slot.startAt });
    return { booking: staffBookingView({ ...booking, memberId: member }) };
}

/**
 * Staff cancel. `useSession` (allowed from the gym's cut-off before the time, for a late cancel or a no-show)
 * uses one PT session the way the desk does, dated on the booked day.
 */
async function staffResolveBooking(user, bookingId, { useSession = false } = {}, cutoffHours = DEFAULT_CUTOFF_HOURS, now = new Date()) {
    const booking = await PtBooking.findById(oid(bookingId, "booking")).lean().exec();
    if (!booking || booking.status !== "booked") throw new PtBookingError(404, "PT_BOOKING_NOT_FOUND", "This booking is no longer active.");
    assertCanManage(user, booking.coachId);
    const late = now.getTime() > new Date(booking.startAt).getTime() - cutoffHours * HOUR_MS;
    if (useSession && !late) {
        throw new PtBookingError(409, "PT_NOT_LATE", `A session can be marked used only within ${cutoffHours} hours of the time, or after it.`);
    }
    if (useSession) {
        const logId = await useBookedSession(booking, user.id);
        await PtBooking.updateOne({ _id: booking._id }, { $set: { status: "used", lateCancel: true, usedLogId: logId, cancelledAt: now } }).exec();
    } else {
        const res = await PtBooking.updateOne({ _id: booking._id, status: "booked" }, { $set: { status: "cancelled", lateCancel: late, cancelledAt: now } }).exec();
        if (!res.modifiedCount) throw new PtBookingError(404, "PT_BOOKING_NOT_FOUND", "This booking is no longer active.");
        if (new Date(booking.startAt) > now) notify(booking.memberId, "pt_booking_cancelled", { at: booking.startAt });
    }
    await PtSlot.updateOne({ _id: booking.slotId, bookedCount: { $gt: 0 } }, { $inc: { bookedCount: -1 } }).exec();
    return { status: useSession ? "used" : "cancelled" };
}

/**
 * Uses one PT session for a late cancel or no-show: the same balance, expiry and one-a-day checks as the desk, and a
 * pt-session entry dated at the booked time (so today's real check-in isn't blocked, and pay and reports land on
 * the right day). Counts toward the coach's PT sessions like a desk check-in.
 */
async function useBookedSession(booking, userId) {
    const { start, end } = dayBounds(booking.dayKey);
    const entry = {
        _id: new mongoose.Types.ObjectId(),
        type: "pt-session",
        text: "Private session marked used by the coach (late cancel or no-show)",
        createdBy: userId,
        createdAt: new Date(booking.startAt),
        updatedAt: new Date(),
        coachId: booking.coachId,
        locationId: null,
    };
    const updated = await Member.findOneAndUpdate(
        {
            _id: booking.memberId,
            couch_subscription_status: "active",
            $expr: { $gt: [{ $ifNull: ["$PT_sessions", 0] }, { $ifNull: ["$used_PT_sessions", 0] }] },
            userlog: { $not: { $elemMatch: { type: "pt-session", createdAt: { $gte: start, $lt: end } } } },
        },
        { $inc: { used_PT_sessions: 1 }, $push: { userlog: entry } },
        { new: true, projection: {
            PT_sessions: 1, used_PT_sessions: 1, current_couch: 1, pt_subscriptions: 1, userlog: 1,
            "subscriptions.startDate": 1, "subscriptions.endDate": 1, "subscriptions.createdAt": 1,
            "subscriptions.refundedAt": 1, "subscriptions.cancelledAt": 1, "subscriptions.packageSnapshot.free_pt_sessions": 1,
        } },
    ).lean().exec();
    if (!updated) {
        throw new PtBookingError(409, "PT_SESSION_NOT_USABLE", "No PT session left to use, or one was already used that day.");
    }
    // What the session is worth, frozen now for the coach's pay (same as the desk). The date goes back to the booked
    // day here: Mongoose stamps a pushed log with now, even with timestamps off. Native driver, filtered by _id.
    const log = (updated.userlog || []).find((row) => String(row._id) === String(entry._id));
    if (log) log.createdAt = entry.createdAt; // ptSessionStamp looks the log up by identity, so fix it in place
    const stamp = log ? ptSessionStamp(updated, log) : {};
    await Member.collection.updateOne(
        { _id: updated._id, "userlog._id": entry._id },
        { $set: { "userlog.$.createdAt": entry.createdAt, ...Object.fromEntries(Object.entries(stamp).map(([k, v]) => [`userlog.$.${k}`, v])) } },
    );
    return entry._id;
}

/** Desk check-in hook: today's PT booking, if any, is attended. Never throws. */
async function markAttended(memberId, now = new Date()) {
    try {
        await PtBooking.updateOne({ memberId, dayKey: dayKey(now), status: "booked" }, { $set: { status: "attended" } }).exec();
    } catch (error) {
        logger.warn("coaching", "Could not mark the PT booking attended", { error: error.message });
    }
}

// ── Member ───────────────────────────────────────────────────────────────────

/** Takes a place atomically, then writes the booking; gives the place back if the booking can't be written. */
async function placeBooking({ slot, member, by, now, ignoreMax = false }) {
    const capacity = ignoreMax
        ? {}
        : { $or: [{ max: null }, { allowOverMax: true }, { $expr: { $lt: ["$bookedCount", "$max"] } }] };
    const taken = await PtSlot.updateOne({ _id: slot._id, status: "open", startAt: { $gt: now }, ...capacity }, { $inc: { bookedCount: 1 } }).exec();
    if (!taken.modifiedCount) throw new PtBookingError(409, "PT_SLOT_FULL", "This time is full. Pick another one.");
    try {
        const doc = await PtBooking.create({
            slotId: slot._id,
            coachId: slot.coachId,
            memberId: member._id,
            startAt: slot.startAt,
            dayKey: dayKey(new Date(slot.startAt)),
            bookedBy: by,
        });
        return doc.toObject ? doc.toObject() : doc;
    } catch (error) {
        await PtSlot.updateOne({ _id: slot._id, bookedCount: { $gt: 0 } }, { $inc: { bookedCount: -1 } }).exec();
        if (error?.code === 11000) throw new PtBookingError(409, "PT_ONE_A_DAY", "You already have a PT session booked that day.");
        throw error;
    }
}

/** The app's booking screen: the member's own coach's open times (no counts), and their bookings. */
async function memberView({ memberId, config, now = new Date() }) {
    const member = await Member.findById(memberId).select(MEMBER_FIELDS).lean().exec();
    const windowDays = Number(config?.booking?.windowDays) || 7;
    const cutoffHours = cutoffOf(config);
    const [upcoming, bookings] = await Promise.all([
        upcomingCount(memberId, now),
        PtBooking.find({ memberId, startAt: { $gte: new Date(now.getTime() - 30 * DAY_MS) }, status: { $ne: "cancelled" } })
            .sort({ startAt: -1 }).limit(30).lean().exec(),
    ]);
    const block = bookingBlock(member, upcoming, now);
    const coachId = member?.current_couch && member.couch_subscription_status === "active" ? member.current_couch : null;
    const slots = coachId
        ? await PtSlot.find({ coachId, status: "open", startAt: { $gt: now, $lte: new Date(now.getTime() + windowDays * DAY_MS) } })
            .sort({ startAt: 1 }).limit(200).lean().exec()
        : [];
    const mineByDay = new Set(bookings.filter((b) => b.status === "booked").map((b) => b.dayKey));
    return {
        canBook: !block,
        reason: block,
        sessionsLeft: sessionsLeft(member),
        cancelCutoffHours: cutoffHours,
        slots: slots.map((s) => ({
            id: String(s._id),
            startAt: s.startAt,
            endAt: s.endAt,
            // Only whether it can be booked: the limit and the count stay on the dashboard.
            available: (s.max == null || s.allowOverMax || (s.bookedCount || 0) < s.max) && !mineByDay.has(dayKey(new Date(s.startAt))),
        })),
        bookings: bookings.map((b) => ({
            id: String(b._id),
            startAt: b.startAt,
            status: b.status === "booked" && new Date(b.startAt) < now ? "missed" : b.status,
            canCancel: b.status === "booked" && now.getTime() <= new Date(b.startAt).getTime() - cutoffHours * HOUR_MS,
        })),
    };
}

const cutoffOf = (config) => {
    const value = Number(config?.booking?.ptCancelCutoffHours);
    return Number.isFinite(value) ? value : DEFAULT_CUTOFF_HOURS;
};

async function memberBook({ memberId, config, slotId, now = new Date() }) {
    const slot = await PtSlot.findById(oid(slotId, "time")).lean().exec();
    if (!slot || slot.status !== "open" || new Date(slot.startAt) <= now) {
        throw new PtBookingError(404, "PT_SLOT_NOT_FOUND", "This time is no longer available.");
    }
    const windowDays = Number(config?.booking?.windowDays) || 7;
    if (new Date(slot.startAt).getTime() > now.getTime() + windowDays * DAY_MS) {
        throw new PtBookingError(409, "OUTSIDE_BOOKING_WINDOW", `You can book up to ${windowDays} days ahead.`);
    }
    const member = await Member.findById(memberId).select(MEMBER_FIELDS).lean().exec();
    const block = bookingBlock(member, await upcomingCount(memberId, now), now);
    if (block) throw new PtBookingError(409, block, BLOCK_MESSAGES[block]);
    if (String(member.current_couch) !== String(slot.coachId)) {
        throw new PtBookingError(403, "PT_NOT_THIS_COACH", "You can book only your own coach's times.");
    }
    if (member.PT_sessions_expDate && dayKey(new Date(slot.startAt)) > dayKey(new Date(member.PT_sessions_expDate))) {
        throw new PtBookingError(409, "PT_ENDS_BEFORE", "Your PT package ends before this day.");
    }
    const booking = await placeBooking({ slot, member, by: "member", now });
    return { booking: { id: String(booking._id), startAt: booking.startAt, status: "booked" } };
}

/** Free cancel until the gym's cut-off; after that the member is told to contact their coach. */
async function memberCancel({ memberId, config, bookingId, now = new Date() }) {
    const booking = await PtBooking.findOne({ _id: oid(bookingId, "booking"), memberId }).lean().exec();
    if (!booking || booking.status !== "booked") throw new PtBookingError(404, "PT_BOOKING_NOT_FOUND", "This booking is no longer active.");
    const cutoffHours = cutoffOf(config);
    if (now.getTime() > new Date(booking.startAt).getTime() - cutoffHours * HOUR_MS) {
        throw new PtBookingError(409, "TOO_LATE_TO_CANCEL", `PT sessions can be cancelled up to ${cutoffHours} hours before. Please contact your coach.`);
    }
    const res = await PtBooking.updateOne({ _id: booking._id, status: "booked" }, { $set: { status: "cancelled", cancelledAt: now } }).exec();
    if (res.modifiedCount) await PtSlot.updateOne({ _id: booking.slotId, bookedCount: { $gt: 0 } }, { $inc: { bookedCount: -1 } }).exec();
    return { cancelled: true };
}

const WHEN = new Intl.DateTimeFormat("en-GB", { timeZone: CAIRO_ZONE, weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

function notify(memberId, kind, { at }) {
    push.notifyMember(memberId, kind, { when: WHEN.format(new Date(at)) }).catch((error) => logger.warn("coaching", "PT booking push failed", { error: error.message }));
}

const REMIND_BEFORE_MS = 2 * HOUR_MS;

/**
 * Pushes "your PT session is soon" about 2 hours before each booked session, once. Bookings made inside that window
 * get none (the member just booked). The flag is set before sending, so a crash can't send it twice.
 */
async function runPtReminders(now = new Date()) {
    const due = { status: "booked", remindedAt: null, startAt: { $gt: now, $lte: new Date(now.getTime() + REMIND_BEFORE_MS) } };
    const tenantIds = await runAsPlatform(() => PtBooking.distinct("tenantId", due));
    let sent = 0;
    for (const tenantId of tenantIds) {
        await runWithTenant({ tenantId: String(tenantId) }, async () => {
            const rows = await PtBooking.find(due).select("memberId startAt createdAt").limit(500).lean().exec();
            for (const b of rows) {
                const claimed = await PtBooking.updateOne({ _id: b._id, remindedAt: null }, { $set: { remindedAt: now } }).exec();
                if (!claimed.modifiedCount) continue;
                if (new Date(b.startAt).getTime() - new Date(b.createdAt).getTime() <= REMIND_BEFORE_MS) continue;
                notify(b.memberId, "pt_booking_reminder", { at: b.startAt });
                sent += 1;
            }
        });
    }
    return { sent };
}

module.exports = {
    PtBookingError,
    bookingBlock,
    listSlots,
    createSlots,
    updateSlot,
    addMember,
    staffResolveBooking,
    useBookedSession,
    markAttended,
    memberView,
    memberBook,
    memberCancel,
    runPtReminders,
};
