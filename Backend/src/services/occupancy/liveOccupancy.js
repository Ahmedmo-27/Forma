/**
 * Live headcount per branch, worked out from members' check-in logs.
 *
 * Nothing is written at check-in time: every check-in writer already stamps a
 * `userlog` entry, so reading those keeps every path counted. A member counts
 * once, in the branch of their latest check-in, until their latest visit ends
 * (see rules.visitEnd). Results are cached per tenant for a short time.
 */
const mongoose = require("mongoose");
const Member = require("../../models/Member");
const Location = require("../../models/Location");
const SessionSlot = require("../../models/SessionSlot");
const { nearestSlot } = require("../../utils/sessionSlotAttendance");
const { normalizeSettings, visitEnd, MAX_VISIT_MS } = require("./rules");

const CACHE_TTL_MS = 60 * 1000;
// A check-in without a slotId is matched to its class's slot within this distance.
const SLOT_MATCH_MS = 3 * 60 * 60 * 1000;
const cache = new Map();

function cacheKey(tenantId) {
    return String(tenantId || "");
}

/** Drop cached counts for a tenant (after its occupancy settings change). */
function invalidateOccupancy(tenantId) {
    cache.delete(cacheKey(tenantId));
}

/** Recent check-in entries, one row per entry: { memberId, at, locationId, sessionId, slotId }. */
async function recentCheckIns(since, now) {
    return Member.aggregate([
        {
            $match: {
                userlog: { $elemMatch: { type: "check-in", createdAt: { $gte: since, $lte: now } } },
            },
        },
        {
            $project: {
                e: {
                    $filter: {
                        input: "$userlog",
                        as: "l",
                        cond: {
                            $and: [
                                { $eq: ["$$l.type", "check-in"] },
                                { $gte: ["$$l.createdAt", since] },
                                { $lte: ["$$l.createdAt", now] },
                            ],
                        },
                    },
                },
            },
        },
        { $unwind: "$e" },
        {
            $project: {
                _id: 0,
                memberId: "$_id",
                at: "$e.createdAt",
                locationId: "$e.locationId",
                sessionId: "$e.sessionId",
                slotId: "$e.slotId",
            },
        },
    ]);
}

/** Map each entry to the class slot it belongs to, where there is one. */
async function slotsForEntries(entries, since, now) {
    const slotIds = [...new Set(entries.filter((e) => e.slotId).map((e) => String(e.slotId)))];
    const sessionIds = [
        ...new Set(entries.filter((e) => !e.slotId && e.sessionId).map((e) => String(e.sessionId))),
    ];
    const [bySlotId, bySession] = await Promise.all([
        slotIds.length
            ? SessionSlot.find({ _id: { $in: slotIds } }).select("_id startAt endAt").lean()
            : [],
        sessionIds.length
            ? SessionSlot.find({
                sessionId: { $in: sessionIds },
                status: { $ne: "cancelled" },
                startAt: {
                    $gte: new Date(since.getTime() - SLOT_MATCH_MS),
                    $lte: new Date(now.getTime() + SLOT_MATCH_MS),
                },
            })
                .select("_id sessionId locationId startAt endAt")
                .lean()
            : [],
    ]);
    const slotMap = new Map(bySlotId.map((s) => [String(s._id), s]));
    return (entry) => {
        if (entry.slotId) return slotMap.get(String(entry.slotId)) || null;
        if (!entry.sessionId) return null;
        let candidates = bySession.filter((s) => String(s.sessionId) === String(entry.sessionId));
        if (entry.locationId) {
            const sameBranch = candidates.filter((s) => String(s.locationId) === String(entry.locationId));
            if (sameBranch.length) candidates = sameBranch;
        }
        const slot = nearestSlot(candidates, entry.at);
        if (!slot) return null;
        return Math.abs(new Date(slot.startAt) - new Date(entry.at)) <= SLOT_MATCH_MS ? slot : null;
    };
}

/**
 * Count members in each branch at `now`.
 * Check-ins with no branch go to the gym's only branch; in a multi-branch gym
 * they are counted in `unassigned` only.
 * @param {{ locations: object[], now?: Date }} args  locations: lean Location docs
 * @returns {Promise<{ counts: Map<string, number>, unassigned: number }>}
 */
async function countByBranch({ locations, now = new Date() }) {
    const settingsById = new Map(locations.map((l) => [String(l._id), normalizeSettings(l.occupancy)]));
    const onlyBranch = locations.length === 1 ? String(locations[0]._id) : null;
    const defaults = normalizeSettings(null);
    const since = new Date(now.getTime() - MAX_VISIT_MS);

    const entries = await recentCheckIns(since, now);
    const slotFor = await slotsForEntries(entries, since, now);

    // Per member: the branch of their latest check-in and the latest end of any visit.
    const byMember = new Map();
    for (const entry of entries) {
        const branch = entry.locationId ? String(entry.locationId) : onlyBranch;
        const settings = (branch && settingsById.get(branch)) || defaults;
        const end = visitEnd(entry.at, slotFor(entry), settings);
        const key = String(entry.memberId);
        const prev = byMember.get(key);
        if (!prev) {
            byMember.set(key, { latestAt: new Date(entry.at), branch, end });
            continue;
        }
        if (new Date(entry.at) > prev.latestAt) {
            prev.latestAt = new Date(entry.at);
            prev.branch = branch;
        }
        if (end > prev.end) prev.end = end;
    }

    const counts = new Map(locations.map((l) => [String(l._id), 0]));
    let unassigned = 0;
    for (const visit of byMember.values()) {
        if (!(visit.end > now)) continue;
        if (visit.branch && counts.has(visit.branch)) counts.set(visit.branch, counts.get(visit.branch) + 1);
        else unassigned += 1;
    }
    return { counts, unassigned };
}

/**
 * Cached live counts for the current tenant (tenant context must be active).
 * @returns {Promise<{ locations: object[], counts: Map<string, number>, unassigned: number, at: Date }>}
 */
async function liveOccupancy(tenantId, { now = new Date(), fresh = false } = {}) {
    const key = cacheKey(tenantId);
    const hit = cache.get(key);
    if (!fresh && hit && hit.expiresAt > Date.now()) return hit.value;

    const locations = await Location.find({}).select("_id name locationId occupancy").sort({ createdAt: 1 }).lean();
    const { counts, unassigned } = await countByBranch({ locations, now });
    const value = { locations, counts, unassigned, at: now };
    cache.set(key, { value, expiresAt: Date.now() + CACHE_TTL_MS });
    return value;
}

/** The branch of a member's most recent check-in that has one, or null. */
async function lastCheckInBranch(memberId) {
    const [row] = await Member.aggregate([
        { $match: { _id: new mongoose.Types.ObjectId(String(memberId)) } },
        {
            $project: {
                last: {
                    $last: {
                        $filter: {
                            input: { $ifNull: ["$userlog", []] },
                            as: "l",
                            cond: {
                                $and: [{ $eq: ["$$l.type", "check-in"] }, { $ne: [{ $ifNull: ["$$l.locationId", null] }, null] }],
                            },
                        },
                    },
                },
            },
        },
    ]);
    return row?.last?.locationId ? String(row.last.locationId) : null;
}

module.exports = {
    countByBranch,
    liveOccupancy,
    lastCheckInBranch,
    invalidateOccupancy,
    _cache: cache,
};
