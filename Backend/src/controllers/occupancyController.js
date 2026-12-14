const mongoose = require("mongoose");
const { z } = require("zod");
const Location = require("../models/Location");
const logger = require("../utils/logger");
const { writeAudit } = require("../utils/audit");
const { resolveAllowedLocationIds, userCanAccessLocation, serializeLocation } = require("../utils/locationScope");
const { normalizeSettings, levelFor, capacityPercent, peakInfo } = require("../services/occupancy/rules");
const { liveOccupancy, lastCheckInBranch, invalidateOccupancy } = require("../services/occupancy/liveOccupancy");

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:mm");

const occupancyBody = z
    .object({
        enabled: z.boolean(),
        busyAt: z.number().int().min(1).max(5000).nullable(),
        packedAt: z.number().int().min(1).max(10000).nullable().optional(),
        showHeadcount: z.boolean(),
        visitMinutes: z.number().int().min(30).max(300),
        classBufferMinutes: z.number().int().min(0).max(60),
        peakHours: z
            .array(z.object({ day: z.number().int().min(0).max(6), start: hhmm, end: hhmm }))
            .max(42),
    })
    .strict()
    .superRefine((v, ctx) => {
        if (v.packedAt != null && (v.busyAt == null || v.packedAt <= v.busyAt)) {
            ctx.addIssue({ code: "custom", path: ["packedAt"], message: "packedAt must be above busyAt" });
        }
        v.peakHours.forEach((w, i) => {
            if (w.start === w.end) {
                ctx.addIssue({ code: "custom", path: ["peakHours", i], message: "start and end must differ" });
            }
        });
    });

function timeZoneOf(tenant) {
    return tenant?.settings?.locale?.timezone || "Africa/Cairo";
}

/** One branch's live status. `count` is left out for members unless the gym shows it. */
function branchStatus(location, count, now, timeZone, { forMember }) {
    const settings = normalizeSettings(location.occupancy);
    const status = {
        locationId: String(location._id),
        name: location.name,
        level: levelFor(count, settings),
        percent: capacityPercent(count, settings),
        ...peakInfo(settings.peakHours, now, timeZone),
    };
    if (!forMember || settings.showHeadcount) status.count = count;
    if (!forMember) {
        status.settings = settings;
    }
    return status;
}

/** GET /api/locations/occupancy: live headcount and settings for the branches this user can see. */
const getStaffOccupancy = async (req, res) => {
    try {
        const now = new Date();
        const live = await liveOccupancy(req.user.tenantId, { now, fresh: req.query.fresh === "1" });
        const allowed = resolveAllowedLocationIds(req.user, req.tenant);
        const visible = allowed === null
            ? live.locations
            : live.locations.filter((l) => allowed.map(String).includes(String(l._id)));
        const tz = timeZoneOf(req.tenant);
        res.json({
            at: live.at,
            timeZone: tz,
            branches: visible.map((l) => branchStatus(l, live.counts.get(String(l._id)) || 0, now, tz, { forMember: false })),
            // Check-ins at a desk with no branch in a multi-branch gym.
            unassigned: allowed === null ? live.unassigned : undefined,
        });
    } catch (error) {
        logger.error("occupancy", "getStaffOccupancy failed", { error: error.message });
        res.status(500).json({ message: "Server error" });
    }
};

/** PATCH /api/locations/:id/occupancy: Owner and General Manager set a branch's busy number and peak hours. */
const updateOccupancySettings = async (req, res) => {
    try {
        if (!["Owner", "General Manager"].includes(req.user.role)) {
            return res.status(403).json({ message: "Only the owner or general manager can change occupancy settings" });
        }
        const parsed = occupancyBody.safeParse(req.body);
        if (!parsed.success) {
            return res.status(400).json({
                code: "INVALID_OCCUPANCY_SETTINGS",
                message: parsed.error.issues[0]?.message || "Invalid settings",
                issues: parsed.error.issues,
            });
        }
        if (!mongoose.Types.ObjectId.isValid(String(req.params.id || ""))) {
            return res.status(404).json({ message: "Location not found" });
        }
        const location = await Location.findById(req.params.id);
        if (!location) return res.status(404).json({ message: "Location not found" });
        if (req.user.role !== "Owner" && !userCanAccessLocation(req.user, req.tenant, location._id)) {
            return res.status(403).json({ code: "LOCATION_FORBIDDEN", message: "You do not have access to this branch" });
        }

        const previous = normalizeSettings(location.occupancy?.toObject ? location.occupancy.toObject() : location.occupancy);
        const next = { ...parsed.data, packedAt: parsed.data.packedAt ?? null };
        location.occupancy = next;
        location.markModified("occupancy");
        await location.save();
        invalidateOccupancy(req.user.tenantId);

        await writeAudit({
            action: "location_occupancy_updated",
            actor: req.user.id,
            actorRole: req.user.role,
            targetType: "location",
            targetId: location._id,
            meta: { name: location.name, locationId: location.locationId, from: previous, to: normalizeSettings(next) },
            req,
        });
        const defaultCheckInMode = await require("../utils/checkInMode").tenantDefaultCheckInMode(req.user.tenantId);
        res.json({ message: "Occupancy settings updated", location: serializeLocation(location, { defaultCheckInMode }) });
    } catch (error) {
        logger.error("occupancy", "updateOccupancySettings failed", { error: error.message });
        res.status(500).json({ message: "Server error" });
    }
};

/**
 * GET /api/member-portal/occupancy: how busy the gym's branches are, for the app's home screen.
 * Only branches the gym switched on. `defaultLocationId` is the branch of the
 * member's last check-in when it is one of them, else the first.
 */
const getMemberOccupancy = async (req, res) => {
    try {
        const now = new Date();
        const live = await liveOccupancy(req.memberAuth.tenantId, { now });
        const shown = live.locations.filter((l) => normalizeSettings(l.occupancy).enabled);
        const tz = timeZoneOf(req.tenant);
        const branches = shown.map((l) =>
            branchStatus(l, live.counts.get(String(l._id)) || 0, now, tz, { forMember: true })
        );
        let defaultLocationId = null;
        if (branches.length) {
            const last = await lastCheckInBranch(req.memberAuth.memberId).catch(() => null);
            defaultLocationId = branches.some((b) => b.locationId === last) ? last : branches[0].locationId;
        }
        res.json({ at: live.at, timeZone: tz, branches, defaultLocationId });
    } catch (error) {
        logger.error("occupancy", "getMemberOccupancy failed", { error: error.message });
        res.status(500).json({ message: "Server error" });
    }
};

module.exports = {
    getStaffOccupancy,
    updateOccupancySettings,
    getMemberOccupancy,
    occupancyBody,
    branchStatus,
};
