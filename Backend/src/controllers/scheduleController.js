const { cancelBookingsForSlot } = require("../services/memberApp/booking");
const { processWaitlistSafely } = require("../services/memberApp/waitlist");
const SessionSeries = require("../models/SessionSeries");
const SessionSlot = require("../models/SessionSlot");
const Location = require("../models/Location");
const User = require("../models/User");
const { allowsSessionsAndSchedule, loadTenantBehavior } = require("../utils/tenantTypeBehavior");
const { TIME_RE, parseHhMm, dateKeyInZone, zonedLocalDateTimeUtc } = require("../utils/scheduleTime");
const { addLocalDays } = require("../services/bi/time");
const { mergePackageLogsIntoSlotAttendance } = require("../utils/sessionSlotAttendance");
const { featureDecision } = require("../middleware/accessMiddleware");
const {
    DEFAULT_HORIZON_DAYS,
    rematerializeSeriesFuture,
    deactivateSeries,
    listSlotsInRange,
    materializeTenantRanges,
    horizonRange,
    assertSessionForSchedule,
} = require("../services/scheduleService");

/** Who may see the people in a class: same as GET /schedule/slots/:id. Everyone else gets the timetable with counts only. */
const ATTENDANCE_KEYS = ["packages", "check_in"];
const ATTENDANCE_ROLES = [
    "Owner",
    "Sales Manager",
    "General Manager",
    "Receptionist",
    "Accountant",
    "Head Coach",
    "Sales",
];

async function assertSessionsEnabled(req) {
    const tenant = await loadTenantBehavior(req.user.tenantId, "settings.locale.timezone");
    if (!allowsSessionsAndSchedule(tenant)) {
        return {
            error: {
                status: 403,
                code: "SESSIONS_DISABLED",
                message: "The schedule isn't available for this gym's type",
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
        const gate = await assertSessionsEnabled(req);
        if (gate.error) return res.status(gate.error.status).json(gate.error);

        const {
            sessionId,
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

        const sessionCheck = await assertSessionForSchedule(sessionId);
        if (sessionCheck.error) return res.status(404).json({ message: sessionCheck.error });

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

        const duration = Number(durationMinutes) || sessionCheck.session.defaultDurationMinutes || 60;
        const seats = Number(capacity) || sessionCheck.session.defaultCapacity || 20;

        const series = await SessionSeries.create({
            sessionId,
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

        const populated = await SessionSeries.findById(series._id)
            .populate("sessionId", "name")
            .populate("locationId", "name locationId")
            .populate("coachIds", "name role");

        res.status(201).json({ message: "Recurring slot created", series: populated });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

const listSeries = async (req, res) => {
    try {
        const gate = await assertSessionsEnabled(req);
        if (gate.error) return res.status(gate.error.status).json(gate.error);

        const filter = { ...req.locationFilter };
        if (req.query.includeInactive !== "true" && req.query.includeInactive !== "1") {
            filter.isActive = true;
        }
        if (req.query.locationId) filter.locationId = req.query.locationId;

        const series = await SessionSeries.find(filter)
            .populate("sessionId", "name")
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
        const gate = await assertSessionsEnabled(req);
        if (gate.error) return res.status(gate.error.status).json(gate.error);

        const series = await SessionSeries.findById(req.params.id);
        if (!series) return res.status(404).json({ message: "Recurring slot not found" });

        if (req.body.sessionId !== undefined) {
            const sessionCheck = await assertSessionForSchedule(req.body.sessionId);
            if (sessionCheck.error) return res.status(404).json({ message: sessionCheck.error });
            series.sessionId = req.body.sessionId;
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

        const populated = await SessionSeries.findById(series._id)
            .populate("sessionId", "name")
            .populate("locationId", "name locationId")
            .populate("coachIds", "name role");

        res.json({ message: "Recurring slot updated", series: populated });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

const deleteSeries = async (req, res) => {
    try {
        const gate = await assertSessionsEnabled(req);
        if (gate.error) return res.status(gate.error.status).json(gate.error);

        const series = await SessionSeries.findById(req.params.id);
        if (!series) return res.status(404).json({ message: "Recurring slot not found" });

        await deactivateSeries(series, gate.timeZone);
        res.json({ message: "Recurring slot deactivated; future unlocked slots cancelled" });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

const getSchedule = async (req, res) => {
    try {
        const gate = await assertSessionsEnabled(req);
        if (gate.error) return res.status(gate.error.status).json(gate.error);

        const timeZone = gate.timeZone;
        const today = dateKeyInZone(new Date(), timeZone);
        const fromKey = String(req.query.from || today).slice(0, 10);
        const toKey = String(req.query.to || addLocalDays(fromKey, 6)).slice(0, 10);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(fromKey) || !/^\d{4}-\d{2}-\d{2}$/.test(toKey)) {
            return res.status(400).json({ message: "from/to must be YYYY-MM-DD" });
        }

        // Keep the default horizon filled, plus the requested window in case it
        // looks past it: one pass over the series, a few queries in all.
        await materializeTenantRanges(
            req.user.tenantId,
            [horizonRange(timeZone, DEFAULT_HORIZON_DAYS), { fromKey, toKey }],
            { timeZone, createdBy: req.user.id }
        );

        const slots = await listSlotsInRange({
            fromKey,
            toKey,
            timeZone,
            locationId: req.query.locationId || req.locationFilter?.locationId || null,
            includeCancelled: req.query.includeCancelled === "true",
        });

        const canSeeAttendance = ATTENDANCE_KEYS.some(
            (key) => featureDecision(req, key, ATTENDANCE_ROLES) === "allow"
        );

        res.json({
            from: fromKey,
            to: toKey,
            timeZone,
            count: slots.length,
            canSeeAttendance,
            slots: canSeeAttendance ? slots : slots.map((slot) => {
                const plain = slot.toJSON();
                return { ...plain, attendees: (plain.attendees || []).map(() => ({})) };
            }),
        });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

const createSlot = async (req, res) => {
    try {
        const gate = await assertSessionsEnabled(req);
        if (gate.error) return res.status(gate.error.status).json(gate.error);

        const {
            sessionId,
            locationId,
            coachIds,
            guestCoachName,
            slotDate,
            startTimeLocal,
            durationMinutes,
            capacity,
        } = req.body;

        const sessionCheck = await assertSessionForSchedule(sessionId);
        if (sessionCheck.error) return res.status(404).json({ message: sessionCheck.error });

        const location = await Location.findById(locationId).select("_id").lean();
        if (!location) return res.status(404).json({ message: "Branch not found" });

        const coaches = normalizeCoachIds(coachIds);
        const guestName = normalizeGuestCoachName(guestCoachName);
        const assignmentErr = assertCoachAssignment(coaches, guestName);
        if (assignmentErr) return res.status(400).json({ message: assignmentErr });
        const coachErr = await assertCoaches(coaches);
        if (coachErr) return res.status(400).json({ message: coachErr });

        const dateKey = String(slotDate || "").slice(0, 10);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) {
            return res.status(400).json({ message: "slotDate must be YYYY-MM-DD" });
        }
        if (!parseHhMm(startTimeLocal)) {
            return res.status(400).json({ message: "startTimeLocal must be HH:mm" });
        }

        const duration = Number(durationMinutes) || sessionCheck.session.defaultDurationMinutes || 60;
        const seats = Number(capacity) || sessionCheck.session.defaultCapacity || 20;
        const startAt = zonedLocalDateTimeUtc(dateKey, String(startTimeLocal).trim(), gate.timeZone);
        const endAt = new Date(startAt.getTime() + Math.max(15, duration) * 60 * 1000);

        let slot;
        try {
            slot = await SessionSlot.create({
                seriesId: null,
                sessionId,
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
                    message: "A slot already exists for this session, branch, and start time",
                });
            }
            throw err;
        }

        const populated = await SessionSlot.findById(slot._id)
            .populate("sessionId", "name allowDropIn dropInPrice")
            .populate("locationId", "name locationId")
            .populate("coachIds", "name role");

        res.status(201).json({ message: "Slot created", slot: populated });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

const updateSlot = async (req, res) => {
    try {
        const gate = await assertSessionsEnabled(req);
        if (gate.error) return res.status(gate.error.status).json(gate.error);

        const slot = await SessionSlot.findById(req.params.id);
        if (!slot) return res.status(404).json({ message: "Slot not found" });

        let locked = false;
        const capacityBefore = Number(slot.capacity) || 0;

        if (req.body.sessionId !== undefined) {
            const sessionCheck = await assertSessionForSchedule(req.body.sessionId);
            if (sessionCheck.error) return res.status(404).json({ message: sessionCheck.error });
            slot.sessionId = req.body.sessionId;
            locked = true;
        }

        if (req.body.slotDate !== undefined || req.body.startTimeLocal !== undefined) {
            const dateKey = String(req.body.slotDate || dateKeyInZone(slot.startAt, gate.timeZone)).slice(0, 10);
            if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) {
                return res.status(400).json({ message: "slotDate must be YYYY-MM-DD" });
            }
            const timeLocal = req.body.startTimeLocal
                || (() => {
                    const parts = new Intl.DateTimeFormat("en-GB", {
                        timeZone: gate.timeZone,
                        hour: "2-digit",
                        minute: "2-digit",
                        hour12: false,
                    }).formatToParts(slot.startAt);
                    const hour = parts.find((p) => p.type === "hour")?.value || "00";
                    const minute = parts.find((p) => p.type === "minute")?.value || "00";
                    return `${hour}:${minute}`;
                })();
            if (!parseHhMm(timeLocal)) {
                return res.status(400).json({ message: "startTimeLocal must be HH:mm" });
            }
            const currentDurationMs = slot.endAt.getTime() - slot.startAt.getTime();
            const durationMinutes = req.body.durationMinutes !== undefined
                ? Math.max(15, Number(req.body.durationMinutes) || 60)
                : Math.max(15, Math.round(currentDurationMs / 60000) || 60);
            const startAt = zonedLocalDateTimeUtc(dateKey, String(timeLocal).trim(), gate.timeZone);
            slot.startAt = startAt;
            slot.endAt = new Date(startAt.getTime() + durationMinutes * 60 * 1000);
            locked = true;
        } else {
            if (req.body.startAt !== undefined) {
                const startAt = new Date(req.body.startAt);
                if (Number.isNaN(startAt.getTime())) {
                    return res.status(400).json({ message: "Invalid startAt" });
                }
                const durationMs = slot.endAt.getTime() - slot.startAt.getTime();
                slot.startAt = startAt;
                if (req.body.endAt === undefined && req.body.durationMinutes === undefined) {
                    slot.endAt = new Date(startAt.getTime() + durationMs);
                }
                locked = true;
            }
            if (req.body.endAt !== undefined) {
                const endAt = new Date(req.body.endAt);
                if (Number.isNaN(endAt.getTime())) {
                    return res.status(400).json({ message: "Invalid endAt" });
                }
                slot.endAt = endAt;
                locked = true;
            } else if (req.body.durationMinutes !== undefined) {
                const durationMinutes = Math.max(15, Number(req.body.durationMinutes) || 60);
                slot.endAt = new Date(slot.startAt.getTime() + durationMinutes * 60 * 1000);
                locked = true;
            }
        }

        if (req.body.coachIds !== undefined || req.body.guestCoachName !== undefined) {
            const coaches = req.body.coachIds !== undefined
                ? normalizeCoachIds(req.body.coachIds)
                : normalizeCoachIds(slot.coachIds);
            const guestName = req.body.guestCoachName !== undefined
                ? normalizeGuestCoachName(req.body.guestCoachName)
                : normalizeGuestCoachName(slot.guestCoachName);
            const assignmentErr = assertCoachAssignment(coaches, guestName);
            if (assignmentErr) return res.status(400).json({ message: assignmentErr });
            const coachErr = await assertCoaches(coaches);
            if (coachErr) return res.status(400).json({ message: coachErr });
            if (req.body.coachIds !== undefined) slot.coachIds = coaches;
            if (req.body.guestCoachName !== undefined) slot.guestCoachName = guestName;
            locked = true;
        }
        if (req.body.capacity !== undefined) {
            slot.capacity = Math.max(1, Number(req.body.capacity) || 1);
            locked = true;
        }
        if (req.body.locationId !== undefined) {
            const location = await Location.findById(req.body.locationId).select("_id").lean();
            if (!location) return res.status(404).json({ message: "Branch not found" });
            slot.locationId = req.body.locationId;
            locked = true;
        }
        if (req.body.status !== undefined) {
            if (!["scheduled", "cancelled"].includes(req.body.status)) {
                return res.status(400).json({ message: "status must be scheduled or cancelled" });
            }
            slot.status = req.body.status;
            locked = true;
        }
        if (locked) slot.seriesLocked = true;

        try {
            await slot.save();
        } catch (err) {
            if (err?.code === 11000) {
                return res.status(409).json({
                    message: "A slot already exists for this session, branch, and start time",
                });
            }
            throw err;
        }

        // More seats on a scheduled class: offer them to its waitlist.
        if (slot.status === "scheduled" && (Number(slot.capacity) || 0) > capacityBefore) {
            await processWaitlistSafely(slot._id);
        }

        const populated = await SessionSlot.findById(slot._id)
            .populate("sessionId", "name allowDropIn dropInPrice")
            .populate("locationId", "name locationId")
            .populate("coachIds", "name role")
            .populate("seriesId", "dayOfWeek startTimeLocal");

        res.json({ message: "Slot updated", slot: populated });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

const cancelSlot = async (req, res) => {
    try {
        const gate = await assertSessionsEnabled(req);
        if (gate.error) return res.status(gate.error.status).json(gate.error);

        const slot = await SessionSlot.findByIdAndUpdate(
            req.params.id,
            { $set: { status: "cancelled", seriesLocked: true } },
            { new: true }
        );
        if (!slot) return res.status(404).json({ message: "Slot not found" });
        // People who booked this class in the member app see it as cancelled.
        const bookingsCancelled = await cancelBookingsForSlot({ slotId: slot._id, userId: req.user.id });
        res.json({ message: "Slot cancelled", slot, bookingsCancelled });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

/**
 * Slot detail with attendance rows (drop-in vs package + package name).
 * Backfills package check-ins from member userlogs when the roster missed them
 * (e.g. early check-in before the old ±2h/3h overlap window).
 * GET /api/schedule/slots/:id
 */
const getSlot = async (req, res) => {
    try {
        const gate = await assertSessionsEnabled(req);
        if (gate.error) return res.status(gate.error.status).json(gate.error);

        let slot = await SessionSlot.findById(req.params.id)
            .populate("sessionId", "name allowDropIn dropInPrice")
            .populate("locationId", "name locationId")
            .populate("coachIds", "name role")
            .populate("seriesId", "dayOfWeek startTimeLocal")
            .populate("attendees.dropInId", "amount paymentMethod guestName note createdAt")
            .lean();

        if (!slot) {
            return res.status(404).json({ message: "Slot not found" });
        }

        try {
            const merged = await mergePackageLogsIntoSlotAttendance(slot, {
                timeZone: gate.timeZone,
                persist: true,
            });
            if (merged.added > 0) {
                slot = await SessionSlot.findById(req.params.id)
                    .populate("sessionId", "name allowDropIn dropInPrice")
                    .populate("locationId", "name locationId")
                    .populate("coachIds", "name role")
                    .populate("seriesId", "dayOfWeek startTimeLocal")
                    .populate("attendees.dropInId", "amount paymentMethod guestName note createdAt")
                    .lean();
            }
        } catch (_) {
            // Attendance still returns from the stored roster if backfill fails.
        }

        const attendance = (slot.attendees || []).map((row) => ({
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
            slot: {
                ...slot,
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
    getSlot,
    createSlot,
    updateSlot,
    cancelSlot,
    TIME_RE,
};
