const ClassSeries = require("../models/ClassSeries");
const ClassSession = require("../models/ClassSession");
const Location = require("../models/Location");
const User = require("../models/User");
const Tenant = require("../models/Tenant");
const { isGymClassesMode } = require("../utils/gymMode");
const { TIME_RE, parseHhMm, dateKeyInZone, zonedLocalDateTimeUtc } = require("../utils/scheduleTime");
const { addLocalDays } = require("../services/bi/time");
const { mergePackageLogsIntoSessionAttendance } = require("../utils/classSessionAttendance");
const {
    DEFAULT_HORIZON_DAYS,
    rematerializeSeriesFuture,
    deactivateSeries,
    listSessionsInRange,
    ensureHorizon,
    assertClassForSchedule,
} = require("../services/scheduleService");

async function assertGymClasses(req) {
    const tenant = await Tenant.findById(req.user.tenantId).select("settings.gymMode settings.locale.timezone").lean();
    if (!isGymClassesMode(tenant)) {
        return {
            error: {
                status: 403,
                code: "GYM_CLASSES_DISABLED",
                message: "Schedule is only available when this gym is set to Gym + Classes mode",
            },
        };
    }
    return {
        timeZone: tenant?.settings?.locale?.timezone || "Africa/Cairo",
    };
}

async function assertCoaches(ids) {
    if (!ids.length) return null;
    const found = await User.find({
        _id: { $in: ids },
        role: { $in: ["Coach", "Head Coach"] },
    }).select("_id").lean();
    if (found.length !== ids.length) return "One or more coaches were not found";
    return null;
}

function normalizeCoachIds(raw) {
    if (!Array.isArray(raw)) return [];
    return [...new Set(raw.map((id) => String(id?._id || id).trim()).filter(Boolean))];
}

function normalizeGuestCoachName(raw) {
    return String(raw || "").trim().slice(0, 120);
}

function assertCoachAssignment(coachIds, guestCoachName) {
    if (!coachIds.length && !guestCoachName) {
        return "Select at least one coach or enter a guest coach name";
    }
    return null;
}

const createSeries = async (req, res) => {
    try {
        const gate = await assertGymClasses(req);
        if (gate.error) return res.status(gate.error.status).json(gate.error);

        const {
            classId,
            locationId,
            coachIds,
            guestCoachName,
            dayOfWeek,
            startTimeLocal,
            durationMinutes,
            capacity,
            effectiveFrom,
            effectiveUntil,
        } = req.body;

        const classCheck = await assertClassForSchedule(classId);
        if (classCheck.error) return res.status(404).json({ message: classCheck.error });

        const location = await Location.findById(locationId).select("_id").lean();
        if (!location) return res.status(404).json({ message: "Branch not found" });

        const coaches = normalizeCoachIds(coachIds);
        const guestName = normalizeGuestCoachName(guestCoachName);
        const assignmentErr = assertCoachAssignment(coaches, guestName);
        if (assignmentErr) return res.status(400).json({ message: assignmentErr });
        const coachErr = await assertCoaches(coaches);
        if (coachErr) return res.status(400).json({ message: coachErr });

        if (!Number.isInteger(Number(dayOfWeek)) || Number(dayOfWeek) < 0 || Number(dayOfWeek) > 6) {
            return res.status(400).json({ message: "dayOfWeek must be 0–6 (Sunday–Saturday)" });
        }
        if (!parseHhMm(startTimeLocal)) {
            return res.status(400).json({ message: "startTimeLocal must be HH:mm" });
        }

        const fromDate = effectiveFrom ? new Date(effectiveFrom) : new Date();
        if (Number.isNaN(fromDate.getTime())) {
            return res.status(400).json({ message: "Invalid effectiveFrom" });
        }
        let untilDate = null;
        if (effectiveUntil) {
            untilDate = new Date(effectiveUntil);
            if (Number.isNaN(untilDate.getTime())) {
                return res.status(400).json({ message: "Invalid effectiveUntil" });
            }
        }

        const duration = Number(durationMinutes) || classCheck.class.defaultDurationMinutes || 60;
        const seats = Number(capacity) || classCheck.class.defaultCapacity || 20;

        const series = await ClassSeries.create({
            classId,
            locationId,
            coachIds: coaches,
            guestCoachName: guestName,
            dayOfWeek: Number(dayOfWeek),
            startTimeLocal: String(startTimeLocal).trim(),
            durationMinutes: Math.max(15, duration),
            capacity: Math.max(1, seats),
            effectiveFrom: fromDate,
            effectiveUntil: untilDate,
            isActive: true,
            createdBy: req.user.id,
        });

        await rematerializeSeriesFuture(series, gate.timeZone, req.user.id);

        const populated = await ClassSeries.findById(series._id)
            .populate("classId", "name")
            .populate("locationId", "name locationId")
            .populate("coachIds", "name role");

        res.status(201).json({ message: "Recurring session created", series: populated });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

const listSeries = async (req, res) => {
    try {
        const gate = await assertGymClasses(req);
        if (gate.error) return res.status(gate.error.status).json(gate.error);

        const filter = {};
        if (req.query.includeInactive !== "true" && req.query.includeInactive !== "1") {
            filter.isActive = true;
        }
        if (req.query.locationId) filter.locationId = req.query.locationId;

        const series = await ClassSeries.find(filter)
            .populate("classId", "name")
            .populate("locationId", "name locationId")
            .populate("coachIds", "name role")
            .sort({ dayOfWeek: 1, startTimeLocal: 1 });

        res.json({ count: series.length, series });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

const updateSeries = async (req, res) => {
    try {
        const gate = await assertGymClasses(req);
        if (gate.error) return res.status(gate.error.status).json(gate.error);

        const series = await ClassSeries.findById(req.params.id);
        if (!series) return res.status(404).json({ message: "Recurring session not found" });

        if (req.body.classId !== undefined) {
            const classCheck = await assertClassForSchedule(req.body.classId);
            if (classCheck.error) return res.status(404).json({ message: classCheck.error });
            series.classId = req.body.classId;
        }
        if (req.body.locationId !== undefined) {
            const location = await Location.findById(req.body.locationId).select("_id").lean();
            if (!location) return res.status(404).json({ message: "Branch not found" });
            series.locationId = req.body.locationId;
        }
        if (req.body.coachIds !== undefined || req.body.guestCoachName !== undefined) {
            const coaches = req.body.coachIds !== undefined
                ? normalizeCoachIds(req.body.coachIds)
                : normalizeCoachIds(series.coachIds);
            const guestName = req.body.guestCoachName !== undefined
                ? normalizeGuestCoachName(req.body.guestCoachName)
                : normalizeGuestCoachName(series.guestCoachName);
            const assignmentErr = assertCoachAssignment(coaches, guestName);
            if (assignmentErr) return res.status(400).json({ message: assignmentErr });
            const coachErr = await assertCoaches(coaches);
            if (coachErr) return res.status(400).json({ message: coachErr });
            if (req.body.coachIds !== undefined) series.coachIds = coaches;
            if (req.body.guestCoachName !== undefined) series.guestCoachName = guestName;
        }
        if (req.body.dayOfWeek !== undefined) {
            const dow = Number(req.body.dayOfWeek);
            if (!Number.isInteger(dow) || dow < 0 || dow > 6) {
                return res.status(400).json({ message: "dayOfWeek must be 0–6" });
            }
            series.dayOfWeek = dow;
        }
        if (req.body.startTimeLocal !== undefined) {
            if (!parseHhMm(req.body.startTimeLocal)) {
                return res.status(400).json({ message: "startTimeLocal must be HH:mm" });
            }
            series.startTimeLocal = String(req.body.startTimeLocal).trim();
        }
        if (req.body.durationMinutes !== undefined) {
            series.durationMinutes = Math.max(15, Number(req.body.durationMinutes) || 60);
        }
        if (req.body.capacity !== undefined) {
            series.capacity = Math.max(1, Number(req.body.capacity) || 1);
        }
        if (req.body.effectiveFrom !== undefined) {
            const fromDate = new Date(req.body.effectiveFrom);
            if (Number.isNaN(fromDate.getTime())) {
                return res.status(400).json({ message: "Invalid effectiveFrom" });
            }
            series.effectiveFrom = fromDate;
        }
        if (req.body.effectiveUntil !== undefined) {
            if (req.body.effectiveUntil === null || req.body.effectiveUntil === "") {
                series.effectiveUntil = null;
            } else {
                const untilDate = new Date(req.body.effectiveUntil);
                if (Number.isNaN(untilDate.getTime())) {
                    return res.status(400).json({ message: "Invalid effectiveUntil" });
                }
                series.effectiveUntil = untilDate;
            }
        }

        await series.save();
        await rematerializeSeriesFuture(series, gate.timeZone, req.user.id);

        const populated = await ClassSeries.findById(series._id)
            .populate("classId", "name")
            .populate("locationId", "name locationId")
            .populate("coachIds", "name role");

        res.json({ message: "Recurring session updated", series: populated });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

const deleteSeries = async (req, res) => {
    try {
        const gate = await assertGymClasses(req);
        if (gate.error) return res.status(gate.error.status).json(gate.error);

        const series = await ClassSeries.findById(req.params.id);
        if (!series) return res.status(404).json({ message: "Recurring session not found" });

        await deactivateSeries(series, gate.timeZone);
        res.json({ message: "Recurring session deactivated; future unlocked sessions cancelled" });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

const getSchedule = async (req, res) => {
    try {
        const gate = await assertGymClasses(req);
        if (gate.error) return res.status(gate.error.status).json(gate.error);

        const timeZone = gate.timeZone;
        const today = dateKeyInZone(new Date(), timeZone);
        const fromKey = String(req.query.from || today).slice(0, 10);
        const toKey = String(req.query.to || addLocalDays(fromKey, 6)).slice(0, 10);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(fromKey) || !/^\d{4}-\d{2}-\d{2}$/.test(toKey)) {
            return res.status(400).json({ message: "from/to must be YYYY-MM-DD" });
        }

        await ensureHorizon(req.user.tenantId, timeZone, DEFAULT_HORIZON_DAYS);
        // Also fill the requested window in case it looks past the default horizon
        const { materializeTenantSchedule } = require("../services/scheduleService");
        await materializeTenantSchedule(req.user.tenantId, {
            fromKey,
            toKey,
            timeZone,
            createdBy: req.user.id,
        });

        const sessions = await listSessionsInRange({
            fromKey,
            toKey,
            timeZone,
            locationId: req.query.locationId || null,
            includeCancelled: req.query.includeCancelled === "true",
        });

        res.json({
            from: fromKey,
            to: toKey,
            timeZone,
            count: sessions.length,
            sessions,
        });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

const createSession = async (req, res) => {
    try {
        const gate = await assertGymClasses(req);
        if (gate.error) return res.status(gate.error.status).json(gate.error);

        const {
            classId,
            locationId,
            coachIds,
            guestCoachName,
            sessionDate,
            startTimeLocal,
            durationMinutes,
            capacity,
        } = req.body;

        const classCheck = await assertClassForSchedule(classId);
        if (classCheck.error) return res.status(404).json({ message: classCheck.error });

        const location = await Location.findById(locationId).select("_id").lean();
        if (!location) return res.status(404).json({ message: "Branch not found" });

        const coaches = normalizeCoachIds(coachIds);
        const guestName = normalizeGuestCoachName(guestCoachName);
        const assignmentErr = assertCoachAssignment(coaches, guestName);
        if (assignmentErr) return res.status(400).json({ message: assignmentErr });
        const coachErr = await assertCoaches(coaches);
        if (coachErr) return res.status(400).json({ message: coachErr });

        const dateKey = String(sessionDate || "").slice(0, 10);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) {
            return res.status(400).json({ message: "sessionDate must be YYYY-MM-DD" });
        }
        if (!parseHhMm(startTimeLocal)) {
            return res.status(400).json({ message: "startTimeLocal must be HH:mm" });
        }

        const duration = Number(durationMinutes) || classCheck.class.defaultDurationMinutes || 60;
        const seats = Number(capacity) || classCheck.class.defaultCapacity || 20;
        const startAt = zonedLocalDateTimeUtc(dateKey, String(startTimeLocal).trim(), gate.timeZone);
        const endAt = new Date(startAt.getTime() + Math.max(15, duration) * 60 * 1000);

        let session;
        try {
            session = await ClassSession.create({
                seriesId: null,
                classId,
                locationId,
                coachIds: coaches,
                guestCoachName: guestName,
                startAt,
                endAt,
                capacity: Math.max(1, seats),
                status: "scheduled",
                seriesLocked: true,
                createdBy: req.user.id,
            });
        } catch (err) {
            if (err?.code === 11000) {
                return res.status(409).json({
                    message: "A session already exists for this class, branch, and start time",
                });
            }
            throw err;
        }

        const populated = await ClassSession.findById(session._id)
            .populate("classId", "name allowDropIn dropInPrice")
            .populate("locationId", "name locationId")
            .populate("coachIds", "name role");

        res.status(201).json({ message: "Session created", session: populated });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

const updateSession = async (req, res) => {
    try {
        const gate = await assertGymClasses(req);
        if (gate.error) return res.status(gate.error.status).json(gate.error);

        const session = await ClassSession.findById(req.params.id);
        if (!session) return res.status(404).json({ message: "Session not found" });

        let locked = false;

        if (req.body.classId !== undefined) {
            const classCheck = await assertClassForSchedule(req.body.classId);
            if (classCheck.error) return res.status(404).json({ message: classCheck.error });
            session.classId = req.body.classId;
            locked = true;
        }

        if (req.body.sessionDate !== undefined || req.body.startTimeLocal !== undefined) {
            const dateKey = String(req.body.sessionDate || dateKeyInZone(session.startAt, gate.timeZone)).slice(0, 10);
            if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) {
                return res.status(400).json({ message: "sessionDate must be YYYY-MM-DD" });
            }
            const timeLocal = req.body.startTimeLocal
                || (() => {
                    const parts = new Intl.DateTimeFormat("en-GB", {
                        timeZone: gate.timeZone,
                        hour: "2-digit",
                        minute: "2-digit",
                        hour12: false,
                    }).formatToParts(session.startAt);
                    const hour = parts.find((p) => p.type === "hour")?.value || "00";
                    const minute = parts.find((p) => p.type === "minute")?.value || "00";
                    return `${hour}:${minute}`;
                })();
            if (!parseHhMm(timeLocal)) {
                return res.status(400).json({ message: "startTimeLocal must be HH:mm" });
            }
            const currentDurationMs = session.endAt.getTime() - session.startAt.getTime();
            const durationMinutes = req.body.durationMinutes !== undefined
                ? Math.max(15, Number(req.body.durationMinutes) || 60)
                : Math.max(15, Math.round(currentDurationMs / 60000) || 60);
            const startAt = zonedLocalDateTimeUtc(dateKey, String(timeLocal).trim(), gate.timeZone);
            session.startAt = startAt;
            session.endAt = new Date(startAt.getTime() + durationMinutes * 60 * 1000);
            locked = true;
        } else {
            if (req.body.startAt !== undefined) {
                const startAt = new Date(req.body.startAt);
                if (Number.isNaN(startAt.getTime())) {
                    return res.status(400).json({ message: "Invalid startAt" });
                }
                const durationMs = session.endAt.getTime() - session.startAt.getTime();
                session.startAt = startAt;
                if (req.body.endAt === undefined && req.body.durationMinutes === undefined) {
                    session.endAt = new Date(startAt.getTime() + durationMs);
                }
                locked = true;
            }
            if (req.body.endAt !== undefined) {
                const endAt = new Date(req.body.endAt);
                if (Number.isNaN(endAt.getTime())) {
                    return res.status(400).json({ message: "Invalid endAt" });
                }
                session.endAt = endAt;
                locked = true;
            } else if (req.body.durationMinutes !== undefined) {
                const durationMinutes = Math.max(15, Number(req.body.durationMinutes) || 60);
                session.endAt = new Date(session.startAt.getTime() + durationMinutes * 60 * 1000);
                locked = true;
            }
        }

        if (req.body.coachIds !== undefined || req.body.guestCoachName !== undefined) {
            const coaches = req.body.coachIds !== undefined
                ? normalizeCoachIds(req.body.coachIds)
                : normalizeCoachIds(session.coachIds);
            const guestName = req.body.guestCoachName !== undefined
                ? normalizeGuestCoachName(req.body.guestCoachName)
                : normalizeGuestCoachName(session.guestCoachName);
            const assignmentErr = assertCoachAssignment(coaches, guestName);
            if (assignmentErr) return res.status(400).json({ message: assignmentErr });
            const coachErr = await assertCoaches(coaches);
            if (coachErr) return res.status(400).json({ message: coachErr });
            if (req.body.coachIds !== undefined) session.coachIds = coaches;
            if (req.body.guestCoachName !== undefined) session.guestCoachName = guestName;
            locked = true;
        }
        if (req.body.capacity !== undefined) {
            session.capacity = Math.max(1, Number(req.body.capacity) || 1);
            locked = true;
        }
        if (req.body.locationId !== undefined) {
            const location = await Location.findById(req.body.locationId).select("_id").lean();
            if (!location) return res.status(404).json({ message: "Branch not found" });
            session.locationId = req.body.locationId;
            locked = true;
        }
        if (req.body.status !== undefined) {
            if (!["scheduled", "cancelled"].includes(req.body.status)) {
                return res.status(400).json({ message: "status must be scheduled or cancelled" });
            }
            session.status = req.body.status;
            locked = true;
        }
        if (locked) session.seriesLocked = true;

        try {
            await session.save();
        } catch (err) {
            if (err?.code === 11000) {
                return res.status(409).json({
                    message: "A session already exists for this class, branch, and start time",
                });
            }
            throw err;
        }

        const populated = await ClassSession.findById(session._id)
            .populate("classId", "name allowDropIn dropInPrice")
            .populate("locationId", "name locationId")
            .populate("coachIds", "name role")
            .populate("seriesId", "dayOfWeek startTimeLocal");

        res.json({ message: "Session updated", session: populated });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

const cancelSession = async (req, res) => {
    try {
        const gate = await assertGymClasses(req);
        if (gate.error) return res.status(gate.error.status).json(gate.error);

        const session = await ClassSession.findByIdAndUpdate(
            req.params.id,
            { $set: { status: "cancelled", seriesLocked: true } },
            { new: true }
        );
        if (!session) return res.status(404).json({ message: "Session not found" });
        res.json({ message: "Session cancelled", session });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

/**
 * Session detail with attendance rows (drop-in vs package + package name).
 * Backfills package check-ins from member userlogs when the roster missed them
 * (e.g. early check-in before the old ±2h/3h overlap window).
 * GET /api/schedule/sessions/:id
 */
const getSession = async (req, res) => {
    try {
        const gate = await assertGymClasses(req);
        if (gate.error) return res.status(gate.error.status).json(gate.error);

        let session = await ClassSession.findById(req.params.id)
            .populate("classId", "name allowDropIn dropInPrice")
            .populate("locationId", "name locationId")
            .populate("coachIds", "name role")
            .populate("seriesId", "dayOfWeek startTimeLocal")
            .populate("attendees.dropInId", "amount paymentMethod guestName note createdAt")
            .lean();

        if (!session) {
            return res.status(404).json({ message: "Session not found" });
        }

        try {
            const merged = await mergePackageLogsIntoSessionAttendance(session, {
                timeZone: gate.timeZone,
                persist: true,
            });
            if (merged.added > 0) {
                session = await ClassSession.findById(req.params.id)
                    .populate("classId", "name allowDropIn dropInPrice")
                    .populate("locationId", "name locationId")
                    .populate("coachIds", "name role")
                    .populate("seriesId", "dayOfWeek startTimeLocal")
                    .populate("attendees.dropInId", "amount paymentMethod guestName note createdAt")
                    .lean();
            }
        } catch (_) {
            // Attendance still returns from the stored roster if backfill fails.
        }

        const attendance = (session.attendees || []).map((row) => ({
            memberId: row.memberId || null,
            memberName: row.memberName || row.dropInId?.guestName || "",
            method: row.method || "package",
            packageName: row.packageName || "",
            subscriptionId: row.subscriptionId || null,
            dropInId: row.dropInId?._id || row.dropInId || null,
            dropIn: row.dropInId && typeof row.dropInId === "object"
                ? {
                    amount: row.dropInId.amount,
                    paymentMethod: row.dropInId.paymentMethod,
                    guestName: row.dropInId.guestName,
                    note: row.dropInId.note,
                    createdAt: row.dropInId.createdAt,
                }
                : null,
            checkedInAt: row.checkedInAt || row.createdAt || null,
            createdAt: row.createdAt || null,
        }));

        res.json({
            session: {
                ...session,
                attendance,
            },
        });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

module.exports = {
    createSeries,
    listSeries,
    updateSeries,
    deleteSeries,
    getSchedule,
    getSession,
    createSession,
    updateSession,
    cancelSession,
    TIME_RE,
};
