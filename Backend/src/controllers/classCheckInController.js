/**
 * Check-in for one scheduled class (SessionSlot).
 *
 * Every class on the schedule has its own roster: staff open it from the
 * schedule and coaches open their current class from "My classes". Each
 * check-in goes through the same package rules as the front desk (package
 * opens this session, covers today, valid at the class's branch, credits
 * left) plus class rules (not cancelled, not full, not already in, inside
 * the check-in window, and a Coach only for classes they teach).
 */
const mongoose = require("mongoose");
const Member = require("../models/Member");
const Session = require("../models/Session");
const SessionSlot = require("../models/SessionSlot");
const Location = require("../models/Location");
const SlotBooking = require("../models/SlotBooking");
const WaitlistEntry = require("../models/WaitlistEntry");
const { ACTIVE_BOOKING_STATUSES } = require("../models/SlotBooking");
const { allowsSessionsAndSchedule, loadTenantBehavior } = require("../utils/tenantTypeBehavior");
const { dateKeyInZone } = require("../utils/scheduleTime");
const { cairoDayBounds } = require("../utils/revenueUtils");
const { buildMemberFilter } = require("../utils/memberLookup");
const { escapeRegex } = require("../utils/username");
const { userCanAccessLocation } = require("../utils/locationScope");
const { maybeClearExpiredSuspension } = require("../utils/memberRestriction");
const { lazyExpireSubscription, isClosedSubscription } = require("../utils/subscriptionUtils");
const { packageOpensSession, burnSessionCredit, sessionCreditsLeftFor, sessionCreditLimit, UNLIMITED_SESSION_CREDITS } = require("../utils/sessionPackageUtils");
const { burnSharedSessionCredit } = require("../utils/sharedPackageUtils");
const { markBookingAttended, hasActiveBooking, findPrepaidDropIn, isPaidDropInBooking } = require("../services/memberApp/booking");
const {
    slotCheckInState,
    evaluateClassEligibility,
    eligibilityView,
    endFreezeOnCheckIn,
    resumeFrozenMember,
    isCoach,
} = require("../utils/classCheckIn");
const { publishLive } = require("../utils/liveEvents");
const { qrCheckInBlocked } = require("../utils/checkInMode");
const { subscriptionUsableAtLocation } = require("../utils/packageLocationEligibility");
const logger = require("../utils/logger");
const { signClassQrToken } = require("../utils/classQrToken");

const LOOKUP_LIMIT = 8;
// Same roles as PATCH/DELETE /members/:id/checkins/:entryId.
const RECORD_EDIT_ROLES = ["Receptionist", "Owner", "General Manager", "Sales Manager", "Sales"];

const ERROR_STATUS = {
    MEMBER_NOT_FOUND: 404,
    ALREADY_CHECKED_IN: 409,
    CLASS_FULL: 409,
    CLASS_CANCELLED: 409,
    CHECKIN_MEMBER_BLOCKED: 403,
    CHECKIN_MEMBER_SUSPENDED: 403,
    NOT_CLASS_COACH: 403,
};

function errorStatus(code) {
    return ERROR_STATUS[code] || 400;
}

async function loadGate(req) {
    const tenant = await loadTenantBehavior(req.user.tenantId, "settings.locale.timezone");
    if (!allowsSessionsAndSchedule(tenant)) {
        return { error: { status: 403, code: "SESSIONS_DISABLED", message: "The schedule isn't available for this gym's type" } };
    }
    return { timeZone: tenant?.settings?.locale?.timezone || "Africa/Cairo" };
}

/** Load the slot and confirm this user may open its roster. */
async function loadSlotForUser(req, slotId) {
    if (!mongoose.Types.ObjectId.isValid(String(slotId || ""))) {
        return { error: { status: 404, message: "Class not found" } };
    }
    // locationId stays a raw id: the branch rule must not be skipped when the
    // branch document can't be loaded.
    const slot = await SessionSlot.findById(slotId)
        .populate("sessionId", "name categoryId isActive")
        .populate("coachIds", "name role")
        .lean();
    if (!slot) return { error: { status: 404, message: "Class not found" } };
    slot.location = slot.locationId
        ? await Location.findById(slot.locationId).select("name").lean()
        : null;

    // Desk staff stay inside their branches; a coach follows the classes they teach.
    if (!isCoach(req.user) && req.user.role !== "Owner"
        && !userCanAccessLocation(req.user, req.tenant, slot.locationId)) {
        return { error: { status: 403, code: "LOCATION_FORBIDDEN", message: "Your staff account isn't allowed to work at this branch. Ask a manager to add the branch to your account." } };
    }
    const state = slotCheckInState(req.user, slot);
    if (state.code === "NOT_CLASS_COACH") {
        return { error: { status: 403, code: state.code, message: state.message } };
    }
    return { slot, state };
}

/** The package was running at that moment (same window the switch endpoint checks). */
function coversDate(sub, when) {
    const at = new Date(when || Date.now());
    return Boolean(sub.startDate && sub.endDate && new Date(sub.startDate) <= at && new Date(sub.endDate) > at);
}

function memberCard(member) {
    return {
        _id: member._id,
        name: member.name,
        memberId: member.memberId ?? null,
        systemId: member.systemId ?? null,
        photo: member.photo || null,
        status: member.status || null,
    };
}

function slotSummary(slot, state) {
    const attendees = slot.attendees || [];
    return {
        _id: slot._id,
        session: slot.sessionId ? { _id: slot.sessionId._id, name: slot.sessionId.name } : null,
        location: slot.location ? { _id: slot.location._id, name: slot.location.name } : null,
        coaches: (slot.coachIds || []).map((c) => ({ _id: c._id || c, name: c.name || "" })),
        guestCoachName: slot.guestCoachName || "",
        startAt: slot.startAt,
        endAt: slot.endAt,
        status: slot.status,
        capacity: slot.capacity,
        checkedInCount: attendees.length,
        bookedCount: Number(slot.bookedCount) || 0,
        checkIn: {
            open: Boolean(state?.ok),
            code: state?.ok ? null : state?.code || null,
            message: state?.ok ? null : state?.message || null,
            opensAt: state?.opensAt || null,
            closesAt: state?.closesAt || null,
        },
    };
}

function loadMembersForEligibility(filter, limit) {
    return Member.find(filter)
        .populate("subscriptions.package")
        .limit(limit)
        .lean();
}

function evaluateLean(member, slot, session, now, bookedIds, paidIds) {
    for (const sub of member.subscriptions || []) lazyExpireSubscription(sub, now);
    return evaluateClassEligibility({
        member,
        slot,
        session,
        now,
        hasOwnBooking: bookedIds.has(String(member._id)),
        paidDropIn: paidIds.has(String(member._id)),
    });
}

/**
 * GET /api/schedule/my-classes?date=YYYY-MM-DD
 * Classes the signed-in coach teaches that day (Head Coach: `scope=all` for every class).
 */
const getMyClasses = async (req, res) => {
    try {
        const gate = await loadGate(req);
        if (gate.error) return res.status(gate.error.status).json(gate.error);
        const dayKey = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.date || ""))
            ? String(req.query.date)
            : dateKeyInZone(new Date(), gate.timeZone);
        const { start, end } = cairoDayBounds(dayKey, dayKey, gate.timeZone);

        const filter = { status: "scheduled", startAt: { $gte: start, $lte: end } };
        const everyone = req.user.role !== "Coach" && req.query.scope === "all";
        if (!everyone) filter.coachIds = req.user.id;
        // Explicit param only, not req.locationFilter: coaches may teach at a branch
        // outside their access list and must still see those classes.
        if (mongoose.Types.ObjectId.isValid(String(req.query.locationId || ""))) {
            filter.locationId = String(req.query.locationId);
        }

        const slots = await SessionSlot.find(filter)
            .populate("sessionId", "name")
            .populate("coachIds", "name role")
            .select("-attendees.dropInId")
            .sort({ startAt: 1 })
            .lean();
        const locationIds = [...new Set(slots.map((s) => String(s.locationId)).filter(Boolean))];
        const locations = locationIds.length
            ? await Location.find({ _id: { $in: locationIds } }).select("name").lean()
            : [];
        const locationById = new Map(locations.map((l) => [String(l._id), l]));
        for (const s of slots) s.location = locationById.get(String(s.locationId)) || null;

        const now = new Date();
        const classes = slots.map((slot) => {
            const state = slotCheckInState(req.user, slot, now);
            const summary = slotSummary(slot, state);
            summary.isNow = now >= new Date(slot.startAt) && now <= new Date(slot.endAt);
            return summary;
        });
        res.json({ date: dayKey, timeZone: gate.timeZone, classes });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

/**
 * GET /api/schedule/slots/:id/roster
 * Who is in, who booked in the app but hasn't arrived (with whether their
 * package lets them in), and whether check-in is open.
 */
const getSlotRoster = async (req, res) => {
    try {
        const gate = await loadGate(req);
        if (gate.error) return res.status(gate.error.status).json(gate.error);
        const loaded = await loadSlotForUser(req, req.params.id);
        if (loaded.error) return res.status(loaded.error.status).json(loaded.error);
        const { slot, state } = loaded;

        // Desk staff and managers may fix or remove a check-in: they need its log record
        // and the member's packages that open this class.
        const canEdit = RECORD_EDIT_ROLES.includes(req.user.role);
        const records = new Map();
        const attendeeIds = (slot.attendees || []).map((row) => row.memberId).filter(Boolean);
        if (canEdit && attendeeIds.length) {
            const rows = await Member.find(
                { _id: { $in: attendeeIds } },
                { userlog: { $elemMatch: { slotId: slot._id, type: "check-in" } }, subscriptions: 1 }
            ).lean();
            for (const m of rows) records.set(String(m._id), m);
        }
        const sessionId = slot.sessionId?._id || slot.sessionId;
        const categoryId = slot.sessionId?.categoryId || null;
        const attendees = (slot.attendees || []).map((row) => {
            const record = records.get(String(row.memberId));
            const entry = record?.userlog?.[0];
            return {
                memberId: row.memberId || null,
                memberName: row.memberName || "",
                method: row.method || "package",
                packageName: row.packageName || "",
                checkedInAt: row.checkedInAt || row.createdAt || null,
                ...(entry ? {
                    entryId: entry._id,
                    subscriptionId: entry.subscriptionId || row.subscriptionId || null,
                    packageOptions: (record.subscriptions || [])
                        .filter((sub) => String(sub._id) === String(entry.subscriptionId)
                            || (!isClosedSubscription(sub)
                                && packageOpensSession(sub, sessionId, categoryId)
                                && coversDate(sub, entry.createdAt)
                                && subscriptionUsableAtLocation(sub, slot.locationId)))
                        .map((sub) => ({ _id: sub._id, name: sub.packageSnapshot?.name || "", endDate: sub.endDate || null })),
                } : {}),
            };
        });

        const bookings = await SlotBooking.find({
            slotId: slot._id,
            memberId: { $nin: attendeeIds },
            active: true,
            status: { $in: ACTIVE_BOOKING_STATUSES },
        }).select("memberId memberName coveredBy status").lean();

        const now = new Date();
        const bookedIds = new Set(bookings.map((b) => String(b.memberId)));
        const paidIds = new Set(bookings.filter(isPaidDropInBooking).map((b) => String(b.memberId)));
        const members = bookings.length
            ? await loadMembersForEligibility({ _id: { $in: bookings.map((b) => b.memberId) } }, bookings.length)
            : [];
        const byId = new Map(members.map((m) => [String(m._id), m]));
        const pending = bookings.map((booking) => {
            const member = byId.get(String(booking.memberId));
            return {
                bookingId: booking._id,
                coveredBy: booking.coveredBy,
                member: member ? memberCard(member) : { _id: booking.memberId, name: booking.memberName },
                // Unpaid drop-in bookings pay at reception first; the class roster can't settle them.
                eligibility: booking.coveredBy === "drop_in" && !isPaidDropInBooking(booking)
                    ? { ok: false, code: "DROP_IN_AT_DESK", message: "Drop-in booking: not paid yet, pays at reception first" }
                    : eligibilityView(member
                        ? evaluateLean(member, slot, slot.sessionId, now, bookedIds, paidIds)
                        : { ok: false, code: "MEMBER_NOT_FOUND", message: "Member not found" }),
            };
        });

        res.json({ slot: slotSummary(slot, state), attendees, pending });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

/**
 * GET /api/schedule/slots/:id/check-in/lookup?q=
 * Find members by ID / barcode / name (desk staff also by phone) and say
 * whether each one can be checked into this class.
 */
const lookupForSlot = async (req, res) => {
    try {
        const gate = await loadGate(req);
        if (gate.error) return res.status(gate.error.status).json(gate.error);
        const loaded = await loadSlotForUser(req, req.params.id);
        if (loaded.error) return res.status(loaded.error.status).json(loaded.error);
        const { slot } = loaded;

        const q = String(req.query.q || "").trim().slice(0, 80);
        if (q.length < 2) return res.json({ results: [] });

        const ors = [];
        const idFilter = buildMemberFilter(q);
        if (idFilter) ors.push(idFilter);
        if (/[a-z؀-ۿ]/i.test(q)) {
            ors.push({ name: { $regex: escapeRegex(q), $options: "i" } });
        }
        const digits = q.replace(/\D/g, "");
        if (!isCoach(req.user) && digits.length >= 6) {
            ors.push({ phones: { $regex: escapeRegex(digits) } });
        }
        if (!ors.length) return res.json({ results: [] });

        const members = await loadMembersForEligibility({ $or: ors }, LOOKUP_LIMIT);
        const now = new Date();
        // Members whose seat is already counted: app bookings and live waitlist holds.
        const [bookedRows, heldRows] = await Promise.all([
            SlotBooking.find({ slotId: slot._id, active: true }).select("memberId coveredBy status").lean(),
            WaitlistEntry.find({ slotId: slot._id, status: "NOTIFIED", reservationExpiresAt: { $gt: now } }).select("memberId").lean(),
        ]);
        const bookedIds = new Set([...bookedRows, ...heldRows].map((b) => String(b.memberId)));
        const paidIds = new Set(bookedRows.filter(isPaidDropInBooking).map((b) => String(b.memberId)));
        const results = members.map((member) => ({
            member: memberCard(member),
            booked: bookedIds.has(String(member._id)),
            eligibility: eligibilityView(evaluateLean(member, slot, slot.sessionId, now, bookedIds, paidIds)),
        }));
        // Eligible people first, then by name.
        results.sort((a, b) => (Number(b.eligibility.ok) - Number(a.eligibility.ok))
            || String(a.member.name).localeCompare(String(b.member.name)));
        res.json({ results });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

/**
 * POST /api/schedule/slots/:id/check-in  { member: "<id | barcode | M123 | S45>" }
 * Checks the member into this class on their package and uses one session credit,
 * or on their paid drop-in booking, which needs no package.
 */
const checkInToSlot = async (req, res) => {
    try {
        const gate = await loadGate(req);
        if (gate.error) return res.status(gate.error.status).json(gate.error);
        const loaded = await loadSlotForUser(req, req.params.id);
        if (loaded.error) return res.status(loaded.error.status).json(loaded.error);
        const { slot } = loaded;
        const now = new Date();

        // A class code can be photographed, so a scan gets the coaches' short window, not the desk's.
        const state = slotCheckInState(req.classQrSelfCheckIn ? { role: "Head Coach" } : req.user, slot, now);
        if (!state.ok) {
            return res.status(errorStatus(state.code)).json({ code: state.code, message: state.message });
        }

        const session = slot.sessionId;
        if (!session || session.isActive === false) {
            return res.status(400).json({ code: "SESSION_INACTIVE", message: "This class's session is no longer active" });
        }

        // Access-card branches refuse a scan of the member's QR code (staff may override).
        const modeBlock = await qrCheckInBlocked(req, { locationId: slot.locationId || null });
        if (modeBlock) return res.status(403).json(modeBlock);

        let identifier = String(req.body?.member || req.body?.memberId || "").trim();
        // Same rule as the desk: member IDs only. A bare number is M<n>; a System ID
        // could match someone else's member ID inside buildMemberFilter's $or.
        if (/^s\d+$/i.test(identifier)) {
            return res.status(400).json({ code: "MEMBER_ID_REQUIRED", message: "Use the member ID, not the System ID" });
        }
        if (/^\d+$/.test(identifier) && identifier.length !== 24) identifier = `M${identifier}`;
        const filter = identifier ? buildMemberFilter(identifier) : null;
        if (!filter) return res.status(404).json({ code: "MEMBER_NOT_FOUND", message: "Member not found" });
        const member = await Member.findOne(filter).populate("subscriptions.package");
        if (!member) return res.status(404).json({ code: "MEMBER_NOT_FOUND", message: "Member not found" });

        await maybeClearExpiredSuspension(member);
        const paidDropIn = await findPrepaidDropIn({ slotId: slot._id, memberId: member._id });
        // End a freeze before picking a package: the package may have "ended" during the freeze.
        if (!paidDropIn && resumeFrozenMember(member, req.user.id, now, "class check-in").expired) {
            await member.save();
            return res.status(400).json({ code: "PACKAGE_EXPIRED", message: "This member's package for this class has expired" });
        }
        for (const sub of member.subscriptions || []) lazyExpireSubscription(sub, now);

        // An app booking or a waitlist hold: the member's seat is already counted.
        const hasOwnBooking = await hasActiveBooking({ slotId: slot._id, memberId: member._id, now });
        const verdict = evaluateClassEligibility({ member, slot, session, now, hasOwnBooking, paidDropIn: Boolean(paidDropIn) });
        if (!verdict.ok) {
            return res.status(errorStatus(verdict.code)).json({
                code: verdict.code,
                message: verdict.message,
                ...(verdict.details ? { details: verdict.details } : {}),
            });
        }
        const currentSub = verdict.subscription || null;
        const packageName = verdict.packageName || "";
        const method = paidDropIn ? "drop_in" : "package";

        // Claim the seat atomically so two devices can't check the same person
        // in twice or overfill the class. Their own app booking already holds a seat.
        const seatAllowance = hasOwnBooking ? 1 : 0;
        const attendeeRow = {
            _id: new mongoose.Types.ObjectId(),
            memberId: member._id,
            memberName: member.name || "",
            method,
            packageName,
            subscriptionId: currentSub?._id || null,
            dropInId: paidDropIn?.dropInId || null,
            checkedInAt: now,
            createdAt: now,
        };
        const claim = await SessionSlot.updateOne(
            {
                _id: slot._id,
                status: "scheduled",
                "attendees.memberId": { $ne: member._id },
                $expr: {
                    $lt: [
                        { $subtract: [
                            { $add: [{ $size: { $ifNull: ["$attendees", []] } }, { $ifNull: ["$bookedCount", 0] }] },
                            seatAllowance,
                        ] },
                        "$capacity",
                    ],
                },
            },
            { $push: { attendees: attendeeRow } }
        );
        if (!claim.modifiedCount) {
            const fresh = await SessionSlot.findById(slot._id).select("status attendees.memberId").lean();
            if (fresh?.status === "cancelled") {
                return res.status(409).json({ code: "CLASS_CANCELLED", message: "This class was cancelled" });
            }
            if ((fresh?.attendees || []).some((a) => String(a.memberId) === String(member._id))) {
                return res.status(409).json({ code: "ALREADY_CHECKED_IN", message: "This member is already checked into this class" });
            }
            return res.status(409).json({ code: "CLASS_FULL", message: "This class is full" });
        }
        const releaseSeat = () => SessionSlot.updateOne(
            { _id: slot._id },
            { $pull: { attendees: { _id: attendeeRow._id } } }
        ).catch(() => {});

        try {
            if (currentSub) {
                const freeze = endFreezeOnCheckIn(member, currentSub, req.user.id, now, "class check-in");
                if (freeze.expired) {
                    await member.save();
                    await releaseSeat();
                    return res.status(400).json({ code: "PACKAGE_EXPIRED", message: "This member's package for this class has expired" });
                }

                const shared = await burnSharedSessionCredit(member, currentSub);
                const burn = shared.handled ? shared : burnSessionCredit(currentSub, session._id, session.categoryId || null);
                if (!burn.ok) {
                    await releaseSeat();
                    return res.status(400).json({ code: "NO_SESSION_CREDITS", message: burn.message });
                }
            }

            const sessionName = session.name || "Class";
            member.userlog.push({
                _id: new mongoose.Types.ObjectId(),
                type: "check-in",
                // "drop-in" in the text keeps this out of package visits (isPackageSessionLog).
                text: `Member checked in · class · ${sessionName}${paidDropIn ? " · drop-in" : ""}${req.classQrSelfCheckIn ? " · scanned class QR" : ""}`,
                createdBy: req.user.id,
                createdAt: now,
                locationId: slot.locationId || null,
                sessionId: session._id,
                sessionName,
                packageName,
                subscriptionId: currentSub?._id || null,
                // Like other drop-in visits, not linked to the slot: the roster editor is for packages.
                ...(paidDropIn ? {} : { slotId: slot._id }),
            });
            member.markModified("subscriptions");
            await member.save();
        } catch (writeErr) {
            await releaseSeat();
            throw writeErr;
        }

        // A member who booked in the app: their booking becomes "attended".
        try {
            await markBookingAttended({ slotId: slot._id, memberId: member._id, now });
        } catch (bookingErr) {
            logger.warn("schedule", "App booking was not settled after class check-in", {
                message: bookingErr.message,
                slotId: String(slot._id),
                memberId: String(member._id),
            });
        }

        publishLive(req.user.tenantId, {
            type: "check-in",
            message: `${member.name} checked in · ${session.name}${packageName ? ` · ${packageName}` : ""}`,
            systemId: member.systemId,
            memberName: member.name,
            status: member.status,
            packageName,
            slotId: slot._id,
        });

        const limit = currentSub ? sessionCreditLimit(currentSub) : UNLIMITED_SESSION_CREDITS;
        return res.status(201).json({
            message: "Checked into class",
            member: memberCard(member),
            attendee: {
                memberId: member._id,
                memberName: member.name,
                method,
                packageName,
                checkedInAt: now,
            },
            ...(limit < UNLIMITED_SESSION_CREDITS ? { sessionCreditsLeft: sessionCreditsLeftFor(currentSub, session._id, session.categoryId || null), sessionCredits: limit } : {}),
        });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

/**
 * GET /api/schedule/classes/:id/qr  (:id = Session)
 * The class's one permanent code, to show on a screen or print.
 */
const getClassQr = async (req, res) => {
    try {
        const gate = await loadGate(req);
        if (gate.error) return res.status(gate.error.status).json(gate.error);
        const session = mongoose.Types.ObjectId.isValid(String(req.params.id))
            ? await Session.findById(req.params.id).select("isActive").lean()
            : null;
        if (!session) return res.status(404).json({ message: "Class not found" });
        if (session.isActive === false) {
            return res.status(400).json({ code: "SESSION_INACTIVE", message: "This class's session is no longer active" });
        }
        res.json({ token: signClassQrToken({ sessionId: session._id, tenantId: req.user.tenantId }) });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

module.exports = {
    getClassQr,
    getMyClasses,
    getSlotRoster,
    lookupForSlot,
    checkInToSlot,
};
