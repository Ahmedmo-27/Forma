const mongoose = require("mongoose");
const ClassSession = require("../models/ClassSession");
const Member = require("../models/Member");
const { cairoDayBounds, dayKey, CAIRO_ZONE } = require("./revenueUtils");

const OVERLAP_BEFORE_MS = 2 * 60 * 60 * 1000;
const OVERLAP_AFTER_MS = 3 * 60 * 60 * 1000;

function isPackageClassLog(log) {
    if (!log || log.type !== "check-in" || !log.classId) return false;
    if (String(log.text || "").toLowerCase().includes("drop-in")) return false;
    return true;
}

function absDiffMs(a, b) {
    return Math.abs(new Date(a).getTime() - new Date(b).getTime());
}

/** Pick the session whose start is closest to `at`. */
function nearestSession(sessions, at) {
    if (!sessions?.length) return null;
    const target = new Date(at).getTime();
    let best = null;
    let bestDiff = Infinity;
    for (const session of sessions) {
        const diff = Math.abs(new Date(session.startAt).getTime() - target);
        if (diff < bestDiff) {
            best = session;
            bestDiff = diff;
        }
    }
    return best;
}

/**
 * Resolve which scheduled session a package check-in belongs to.
 * Prefer explicit sessionId → overlapping "now" window → same calendar day
 * (location match preferred, then nearest startAt).
 */
async function findSessionForPackageCheckIn({
    classId,
    locationId = null,
    sessionId = null,
    now = new Date(),
    timeZone = CAIRO_ZONE,
}) {
    if (sessionId && mongoose.Types.ObjectId.isValid(String(sessionId))) {
        const explicit = await ClassSession.findOne({
            _id: sessionId,
            classId,
            status: "scheduled",
        });
        if (explicit) return explicit;
    }

    const windowStart = new Date(now.getTime() - OVERLAP_BEFORE_MS);
    const windowEnd = new Date(now.getTime() + OVERLAP_AFTER_MS);
    const overlapFilter = {
        classId,
        status: "scheduled",
        startAt: { $lte: windowEnd },
        endAt: { $gte: windowStart },
    };

    async function firstMatch(filter) {
        const rows = await ClassSession.find(filter).sort({ startAt: 1 }).limit(1).lean();
        return rows[0] || null;
    }

    let session = null;
    if (locationId) {
        session = await firstMatch({ ...overlapFilter, locationId });
    }
    if (!session) {
        session = await firstMatch(overlapFilter);
    }
    if (session) {
        // Re-load as a document when callers need to push attendees + save.
        return ClassSession.findById(session._id);
    }

    // Same calendar day in the gym timezone — covers early desk check-ins
    // for an evening class (e.g. 14:46 → 18:00 Hyrox).
    const day = dayKey(now, timeZone);
    const { start: dayStart, end: dayEnd } = cairoDayBounds(day, day, timeZone);
    const dayFilter = {
        classId,
        status: "scheduled",
        startAt: { $gte: dayStart, $lte: dayEnd },
    };

    let daySessions = [];
    if (locationId) {
        daySessions = await ClassSession.find({ ...dayFilter, locationId }).sort({ startAt: 1 }).lean();
    }
    if (!daySessions.length) {
        daySessions = await ClassSession.find(dayFilter).sort({ startAt: 1 }).lean();
    }
    const nearest = nearestSession(daySessions, now);
    if (!nearest) return null;
    return ClassSession.findById(nearest._id);
}

/**
 * Append a package attendee to the session roster when not already present.
 */
async function attachPackageCheckInToSession({
    classId,
    locationId,
    member,
    packageName,
    subscriptionId,
    sessionId,
    now,
    timeZone = CAIRO_ZONE,
}) {
    const session = await findSessionForPackageCheckIn({
        classId,
        locationId,
        sessionId,
        now,
        timeZone,
    });
    if (!session) return null;

    const already = (session.attendees || []).some(
        (a) => a.memberId && String(a.memberId) === String(member._id)
    );
    if (already) {
        // Enrich blank package snapshots on older roster rows.
        const row = (session.attendees || []).find(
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
        if (dirty) await session.save();
        return session;
    }

    session.attendees.push({
        memberId: member._id,
        memberName: member.name || "",
        method: "package",
        packageName: packageName || "",
        subscriptionId: subscriptionId || null,
        dropInId: null,
        checkedInAt: now,
    });
    await session.save();
    return session;
}

/**
 * Best-effort package label for a historical class check-in when the log
 * did not store packageName (pre-fix rows).
 */
function packageNameFromSubscriptions(subscriptions, at, classId = null) {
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
        // Prefer a subscription that looks class-related when we know the class.
        const snap = sub.packageSnapshot || {};
        if (classId && snap.opensAllClasses) return name;
        if (classId && Array.isArray(snap.opensClassIds)) {
            const allowed = snap.opensClassIds.map(String);
            if (allowed.includes(String(classId))) return name;
        }
        if (snap.activityType && snap.activityType !== "gym") {
            return name;
        }
        if (Number(snap.classCredits) > 0) {
            return name;
        }
    }
    return fallback;
}

function logMatchesSessionDay(log, session, timeZone = CAIRO_ZONE) {
    if (!isPackageClassLog(log)) return false;
    if (String(log.classId) !== String(session.classId)) return false;
    if (log.sessionId && String(log.sessionId) === String(session._id)) return true;
    const logDay = dayKey(log.createdAt, timeZone);
    const sessionDay = dayKey(session.startAt, timeZone);
    if (!logDay || logDay !== sessionDay) return false;
    if (log.locationId && session.locationId
        && String(log.locationId) !== String(session.locationId)) {
        return false;
    }
    return true;
}

/**
 * Merge package class check-in logs onto a session's attendance list when
 * the roster is missing historical package check-ins. Optionally persists
 * new rows onto ClassSession.attendees.
 */
function asObjectId(value) {
    if (!value) return null;
    if (value instanceof mongoose.Types.ObjectId) return value;
    const raw = value._id || value;
    const text = String(raw);
    return mongoose.Types.ObjectId.isValid(text) ? new mongoose.Types.ObjectId(text) : null;
}

async function mergePackageLogsIntoSessionAttendance(session, {
    timeZone = CAIRO_ZONE,
    persist = true,
} = {}) {
    if (!session?._id || !session.classId) {
        return { attendance: session?.attendees || [], added: 0 };
    }

    const classId = asObjectId(session.classId);
    const locationId = asObjectId(session.locationId);
    if (!classId) {
        return { attendance: session?.attendees || [], added: 0 };
    }

    const day = dayKey(session.startAt, timeZone);
    const { start: dayStart, end: dayEnd } = cairoDayBounds(day, day, timeZone);

    const members = await Member.find({
        userlog: {
            $elemMatch: {
                type: "check-in",
                classId,
                createdAt: { $gte: dayStart, $lte: dayEnd },
            },
        },
    })
        .select("_id name userlog subscriptions")
        .lean();

    // Same-day sessions for nearest-session attribution when multiple occur.
    const daySessions = await ClassSession.find({
        classId,
        status: { $ne: "cancelled" },
        startAt: { $gte: dayStart, $lte: dayEnd },
        ...(locationId ? { locationId } : {}),
    })
        .select("_id startAt locationId")
        .lean();

    const existingIds = new Set(
        (session.attendees || [])
            .filter((a) => a.memberId)
            .map((a) => String(a.memberId))
    );

    const additions = [];
    for (const member of members) {
        if (existingIds.has(String(member._id))) continue;
        const sessionForMatch = {
            ...session,
            classId,
            locationId: locationId || session.locationId,
        };
        const logs = (member.userlog || [])
            .filter((log) => logMatchesSessionDay(log, sessionForMatch, timeZone))
            .sort((a, b) => absDiffMs(a.createdAt, session.startAt) - absDiffMs(b.createdAt, session.startAt));
        if (!logs.length) continue;

        const log = logs[0];
        // Attribute to the nearest same-day session so a morning check-in
        // for an evening class still lands on the right roster when only one
        // session exists; with multiple, nearest startAt wins.
        const nearest = nearestSession(daySessions.length ? daySessions : [session], log.createdAt);
        if (nearest && String(nearest._id) !== String(session._id)) continue;

        const packageName = log.packageName
            || packageNameFromSubscriptions(member.subscriptions, log.createdAt, classId)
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
        return { attendance: session.attendees || [], added: 0 };
    }

    if (persist) {
        const doc = await ClassSession.findById(session._id);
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
            return { attendance: doc.attendees, added: additions.length, session: doc };
        }
    }

    return {
        attendance: [...(session.attendees || []), ...additions],
        added: additions.length,
    };
}

module.exports = {
    findSessionForPackageCheckIn,
    attachPackageCheckInToSession,
    packageNameFromSubscriptions,
    mergePackageLogsIntoSessionAttendance,
    isPackageClassLog,
    nearestSession,
};
