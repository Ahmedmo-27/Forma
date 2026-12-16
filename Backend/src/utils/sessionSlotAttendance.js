const mongoose = require("mongoose");
const SessionSlot = require("../models/SessionSlot");
const Member = require("../models/Member");
const { cairoDayBounds, dayKey, CAIRO_ZONE } = require("./revenueUtils");
const SlotBooking = require("../models/SlotBooking");
const { STAFF_OPENS_BEFORE_MS } = require("./classCheckIn");
const { findBookingForCheckIn, markBookingAttended } = require("../services/memberApp/booking");

const OVERLAP_BEFORE_MS = 2 * 60 * 60 * 1000;
const OVERLAP_AFTER_MS = 3 * 60 * 60 * 1000;

function isPackageSessionLog(log) {
    if (!log || log.type !== "check-in" || !log.sessionId) return false;
    if (String(log.text || "").toLowerCase().includes("drop-in")) return false;
    return true;
}

function absDiffMs(a, b) {
    return Math.abs(new Date(a).getTime() - new Date(b).getTime());
}

/** Pick the slot whose start is closest to `at`. */
function nearestSlot(slots, at) {
    if (!slots?.length) return null;
    const target = new Date(at).getTime();
    let best = null;
    let bestDiff = Infinity;
    for (const slot of slots) {
        const diff = Math.abs(new Date(slot.startAt).getTime() - target);
        if (diff < bestDiff) {
            best = slot;
            bestDiff = diff;
        }
    }
    return best;
}

/**
 * Resolve which scheduled slot a package check-in belongs to.
 * Prefer explicit slotId → overlapping "now" window → same calendar day
 * (location match preferred, then nearest startAt).
 */
async function findSlotForPackageCheckIn({
    sessionId,
    locationId = null,
    slotId = null,
    now = new Date(),
    timeZone = CAIRO_ZONE,
}) {
    if (slotId && mongoose.Types.ObjectId.isValid(String(slotId))) {
        const explicit = await SessionSlot.findOne({
            _id: slotId,
            sessionId,
            status: "scheduled",
        });
        if (explicit) return explicit;
    }

    const windowStart = new Date(now.getTime() - OVERLAP_BEFORE_MS);
    const windowEnd = new Date(now.getTime() + OVERLAP_AFTER_MS);
    const overlapFilter = {
        sessionId,
        status: "scheduled",
        startAt: { $lte: windowEnd },
        endAt: { $gte: windowStart },
    };

    async function firstMatch(filter) {
        const rows = await SessionSlot.find(filter).sort({ startAt: 1 }).limit(1).lean();
        return rows[0] || null;
    }

    let slot = null;
    if (locationId) {
        slot = await firstMatch({ ...overlapFilter, locationId });
    }
    if (!slot) {
        slot = await firstMatch(overlapFilter);
    }
    if (slot) {
        // Re-load as a document when callers need to push attendees + save.
        return SessionSlot.findById(slot._id);
    }

    // Same calendar day in the gym timezone — covers early desk check-ins
    // for an evening session (e.g. 14:46 → 18:00 Hyrox).
    const day = dayKey(now, timeZone);
    const { start: dayStart, end: dayEnd } = cairoDayBounds(day, day, timeZone);
    const dayFilter = {
        sessionId,
        status: "scheduled",
        startAt: { $gte: dayStart, $lte: dayEnd },
    };

    let daySlots = [];
    if (locationId) {
        daySlots = await SessionSlot.find({ ...dayFilter, locationId }).sort({ startAt: 1 }).lean();
    }
    if (!daySlots.length) {
        daySlots = await SessionSlot.find(dayFilter).sort({ startAt: 1 }).lean();
    }
    const nearest = nearestSlot(daySlots, now);
    if (!nearest) return null;
    return SessionSlot.findById(nearest._id);
}

/**
 * True when the member booked a later class of this session today, its check-in
 * hasn't opened, and no other class of the session is open for them to join now.
 * Until it opens they stay on the booking list, not the attendance list.
 */
async function isBookedClassNotOpenYet({ memberId, sessionId, now = new Date(), timeZone = CAIRO_ZONE }) {
    const opensUpTo = new Date(now.getTime() + STAFF_OPENS_BEFORE_MS);
    const day = dayKey(now, timeZone);
    const { end } = cairoDayBounds(day, day, timeZone);
    const booked = await SlotBooking.exists({ memberId, sessionId, active: true, startAt: { $gt: opensUpTo, $lte: end } });
    if (!booked) return false;
    return !(await SessionSlot.exists({ sessionId, status: "scheduled", startAt: { $lte: opensUpTo }, endAt: { $gte: now } }));
}

/**
 * Append a package attendee to the slot roster when not already present.
 */
async function attachPackageCheckInToSlot({
    sessionId,
    locationId,
    member,
    packageName,
    subscriptionId,
    slotId,
    now,
    timeZone = CAIRO_ZONE,
}) {
    // A member who booked in the app goes to the class they booked, not just
    // the nearest one of that session.
    let targetSlotId = slotId;
    if (!targetSlotId && member?._id) {
        const booking = await findBookingForCheckIn({ memberId: member._id, sessionId, now: now || new Date() });
        if (booking) targetSlotId = booking.slotId;
    }
    const slot = await findSlotForPackageCheckIn({
        sessionId,
        locationId,
        slotId: targetSlotId,
        now,
        timeZone,
    });
    if (!slot) return null;
    const settleBooking = () => markBookingAttended({ slotId: slot._id, memberId: member._id, now: now || new Date() });

    const already = (slot.attendees || []).some(
        (a) => a.memberId && String(a.memberId) === String(member._id)
    );
    if (already) {
        // Enrich blank package snapshots on older roster rows.
        const row = (slot.attendees || []).find(
            (a) => a.memberId && String(a.memberId) === String(member._id)
        );
        let dirty = false;
        if (row && packageName && !row.packageName) {
            row.packageName = packageName;
            dirty = true;
        }
        if (row && subscriptionId && !row.subscriptionId) {
            row.subscriptionId = subscriptionId;
            dirty = true;
        }
        if (dirty) await slot.save();
        await settleBooking();
        return slot;
    }

    slot.attendees.push({
        memberId: member._id,
        memberName: member.name || "",
        method: "package",
        packageName: packageName || "",
        subscriptionId: subscriptionId || null,
        dropInId: null,
        checkedInAt: now,
    });
    await slot.save();
    await settleBooking();
    return slot;
}

/**
 * Best-effort package label for a historical session check-in when the log
 * did not store packageName (pre-fix rows).
 */
function packageNameFromSubscriptions(subscriptions, at, sessionId = null) {
    const when = at ? new Date(at) : null;
    if (!when || Number.isNaN(when.getTime())) return "";
    const list = subscriptions || [];
    let fallback = "";
    for (let i = list.length - 1; i >= 0; i -= 1) {
        const sub = list[i];
        if (!sub?.startDate || !sub?.endDate) continue;
        const start = new Date(sub.startDate);
        const end = new Date(sub.endDate);
        if (start > when || end <= when) continue;
        const name = sub.packageSnapshot?.name
            || (sub.package && typeof sub.package === "object" ? sub.package.name : "")
            || "";
        if (!name) continue;
        if (!fallback) fallback = name;
        // Prefer a subscription that looks session-related when we know the session.
        const snap = sub.packageSnapshot || {};
        if (sessionId && snap.opensAllSessions) return name;
        if (sessionId && Array.isArray(snap.opensSessionIds)) {
            const allowed = snap.opensSessionIds.map(String);
            if (allowed.includes(String(sessionId))) return name;
        }
        if (snap.activityType && snap.activityType !== "gym") {
            return name;
        }
        if (Number(snap.sessionCredits) > 0) {
            return name;
        }
    }
    return fallback;
}

function logMatchesSlotDay(log, slot, timeZone = CAIRO_ZONE) {
    if (!isPackageSessionLog(log)) return false;
    if (String(log.sessionId) !== String(slot.sessionId)) return false;
    if (log.slotId && String(log.slotId) === String(slot._id)) return true;
    const logDay = dayKey(log.createdAt, timeZone);
    const slotDay = dayKey(slot.startAt, timeZone);
    if (!logDay || logDay !== slotDay) return false;
    if (log.locationId && slot.locationId
        && String(log.locationId) !== String(slot.locationId)) {
        return false;
    }
    return true;
}

/**
 * Merge package session check-in logs onto a slot's attendance list when
 * the roster is missing historical package check-ins. Optionally persists
 * new rows onto SessionSlot.attendees.
 */
function asObjectId(value) {
    if (!value) return null;
    if (value instanceof mongoose.Types.ObjectId) return value;
    const raw = value._id || value;
    const text = String(raw);
    return mongoose.Types.ObjectId.isValid(text) ? new mongoose.Types.ObjectId(text) : null;
}

async function mergePackageLogsIntoSlotAttendance(slot, {
    timeZone = CAIRO_ZONE,
    persist = true,
} = {}) {
    if (!slot?._id || !slot.sessionId) {
        return { attendance: slot?.attendees || [], added: 0 };
    }

    const sessionId = asObjectId(slot.sessionId);
    const locationId = asObjectId(slot.locationId);
    if (!sessionId) {
        return { attendance: slot?.attendees || [], added: 0 };
    }

    const day = dayKey(slot.startAt, timeZone);
    const { start: dayStart, end: dayEnd } = cairoDayBounds(day, day, timeZone);

    const members = await Member.find({
        userlog: {
            $elemMatch: {
                type: "check-in",
                sessionId,
                createdAt: { $gte: dayStart, $lte: dayEnd },
            },
        },
    })
        .select("_id name userlog subscriptions")
        .lean();

    // Same-day slots for nearest-slot attribution when multiple occur.
    const daySlots = await SessionSlot.find({
        sessionId,
        status: { $ne: "cancelled" },
        startAt: { $gte: dayStart, $lte: dayEnd },
        ...(locationId ? { locationId } : {}),
    })
        .select("_id startAt locationId")
        .lean();

    const existingIds = new Set(
        (slot.attendees || [])
            .filter((a) => a.memberId)
            .map((a) => String(a.memberId))
    );

    const additions = [];
    for (const member of members) {
        if (existingIds.has(String(member._id))) continue;
        const slotForMatch = {
            ...slot,
            sessionId,
            locationId: locationId || slot.locationId,
        };
        const logs = (member.userlog || [])
            .filter((log) => logMatchesSlotDay(log, slotForMatch, timeZone))
            .sort((a, b) => absDiffMs(a.createdAt, slot.startAt) - absDiffMs(b.createdAt, slot.startAt));
        if (!logs.length) continue;

        const log = logs[0];
        // Attribute to the nearest same-day slot so a morning check-in
        // for an evening session still lands on the right roster when only one
        // slot exists; with multiple, nearest startAt wins.
        const nearest = nearestSlot(daySlots.length ? daySlots : [slot], log.createdAt);
        if (nearest && String(nearest._id) !== String(slot._id)) continue;

        const packageName = log.packageName
            || packageNameFromSubscriptions(member.subscriptions, log.createdAt, sessionId)
            || "";
        additions.push({
            memberId: member._id,
            memberName: member.name || "",
            method: "package",
            packageName,
            subscriptionId: log.subscriptionId || null,
            dropInId: null,
            checkedInAt: log.createdAt || null,
            createdAt: log.createdAt || new Date(),
            _fromLog: true,
        });
        existingIds.add(String(member._id));
    }

    if (!additions.length) {
        return { attendance: slot.attendees || [], added: 0 };
    }

    if (persist) {
        const doc = await SessionSlot.findById(slot._id);
        if (doc) {
            for (const row of additions) {
                const already = (doc.attendees || []).some(
                    (a) => a.memberId && String(a.memberId) === String(row.memberId)
                );
                if (already) continue;
                doc.attendees.push({
                    memberId: row.memberId,
                    memberName: row.memberName,
                    method: "package",
                    packageName: row.packageName,
                    subscriptionId: row.subscriptionId,
                    dropInId: null,
                    checkedInAt: row.checkedInAt,
                });
            }
            await doc.save();
            for (const row of additions) {
                await markBookingAttended({ slotId: doc._id, memberId: row.memberId, now: row.checkedInAt || new Date() });
            }
            return { attendance: doc.attendees, added: additions.length, slot: doc };
        }
    }

    return {
        attendance: [...(slot.attendees || []), ...additions],
        added: additions.length,
    };
}

module.exports = {
    findSlotForPackageCheckIn,
    attachPackageCheckInToSlot,
    isBookedClassNotOpenYet,
    packageNameFromSubscriptions,
    mergePackageLogsIntoSlotAttendance,
    isPackageSessionLog,
    nearestSlot,
};
