const mongoose = require("mongoose");
const Member = require("../models/Member");
const User = require("../models/User");
const WorkoutPlan = require("../models/WorkoutPlan");
const NutritionPlan = require("../models/NutritionPlan");
const BodyMeasurement = require("../models/BodyMeasurement");
const { activePtSubscription, latestPtSubscription, PT_MEMBER_FIELDS, HAS_PT_FILTER } = require("../utils/coachingAccess");
const { fail } = require("./coachingPlanController");
const { coachingClientsQuerySchema } = require("../validation/coachingProgressSchemas");

/**
 * GET /api/coaching/clients — "My PT clients" (coaching phase C4).
 * A PT client is a member with an assigned coach (current_couch) and a PT period: a PT purchase, or a membership
 * whose package includes PT sessions (utils/coachingAccess.js ptPeriods).
 *   - Coach: their own clients (current_couch is the user).
 *   - Head Coach, Owner, General Manager: every member with a coach, optional ?coachId.
 * The default list is active PT only; ?status=expired shows clients whose PT ended in the last 60 days, so a coach
 * can still hide their old plans.
 * Each row: member basics, coach, PT period, days left, latest workout / nutrition plan summary, last measurement,
 * and flags the coach should act on.
 */

const RECENT_DAYS = 60;
const ENDING_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;
const ALL_CLIENT_ROLES = new Set(["Head Coach", "Owner", "General Manager"]);
const MEMBER_FIELDS = `name memberId phone photo PT_sessions used_PT_sessions ${PT_MEMBER_FIELDS}`;
const PLAN_FIELDS = "memberId status version visibleToMember hiddenReason hasUnpublishedChanges manuallyUnhidden title createdAt";

function startOfDay(date) {
    const d = new Date(date);
    d.setHours(0, 0, 0, 0);
    return d;
}

function escapeRegex(text) {
    return String(text).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Whole days from today until the period's end date (0 on the last day, negative once it has ended). */
function daysUntil(endDate, now = new Date()) {
    return Math.round((startOfDay(endDate) - startOfDay(now)) / DAY_MS);
}

function planSummary(plan) {
    if (!plan) return null;
    return {
        id: String(plan._id),
        title: plan.title,
        status: plan.status,
        version: plan.version || 0,
        visibleToMember: Boolean(plan.visibleToMember),
        hiddenReason: plan.hiddenReason || null,
        hasUnpublishedChanges: Boolean(plan.hasUnpublishedChanges),
    };
}

/** PT state, plan summaries and flags for one member. Pure. */
function buildClientRow(member, { workout, nutrition, lastMeasuredAt, coachName, now = new Date() } = {}) {
    const active = activePtSubscription(member, now);
    const period = active || latestPtSubscription(member, now);
    const daysLeft = period ? daysUntil(period.endDate, now) : null;
    const sessionsLeft = Number.isFinite(member.PT_sessions)
        ? Math.max(0, (member.PT_sessions || 0) - (member.used_PT_sessions || 0))
        : null;
    const plans = [workout, nutrition].filter(Boolean);
    const unpublished = plans.some((p) => p.status === "draft" || (p.status === "published" && p.hasUnpublishedChanges));
    const visiblePublished = plans.some((p) => p.status === "published" && p.visibleToMember);
    const flags = [];
    if (!plans.length) flags.push("no_plan");
    if (unpublished) flags.push("draft_unpublished");
    if (active && daysLeft != null && daysLeft <= ENDING_DAYS) flags.push("pt_ending");
    if (!active && visiblePublished) flags.push("pt_expired_visible");
    let ptStatus = "none";
    if (active) ptStatus = daysLeft <= ENDING_DAYS ? "ending" : "active";
    else if (period) ptStatus = "expired";
    return {
        id: String(member._id),
        name: member.name,
        memberId: member.memberId ?? null,
        phone: member.phone || null,
        photo: member.photo || null,
        coachId: member.current_couch ? String(member.current_couch) : null,
        coachName: coachName || null,
        pt: period
            ? {
                id: period._id ? String(period._id) : null,
                startDate: period.startDate,
                endDate: period.endDate,
                sessions: period.sessions ?? null,
                sessionsLeft: active ? sessionsLeft : null,
                active: Boolean(active),
                daysLeft,
            }
            : null,
        ptStatus,
        workout: planSummary(workout),
        nutrition: planSummary(nutrition),
        lastMeasuredAt: lastMeasuredAt || null,
        flags,
    };
}

/** Whether a row passes the PT status filter. Coaches only ever see "recent" clients. */
function matchesStatus(row, status, now = new Date()) {
    if (!row.pt) return status === "all";
    const ended = !row.pt.active;
    const endedDaysAgo = ended ? -row.pt.daysLeft : 0;
    switch (status) {
        case "active":
            return !ended;
        case "ending":
            return row.ptStatus === "ending";
        case "expired":
            return ended && endedDaysAgo <= RECENT_DAYS;
        case "all":
            return true;
        case "recent":
        default:
            return !ended || endedDaysAgo <= RECENT_DAYS;
    }
}

/** Latest non-archived plan per member. */
async function latestPlans(Model, memberIds) {
    if (!memberIds.length) return new Map();
    const rows = await Model.find({ memberId: { $in: memberIds }, status: { $ne: "archived" } })
        .select(PLAN_FIELDS)
        .sort({ createdAt: -1 })
        .lean();
    const map = new Map();
    for (const row of rows) {
        const key = String(row.memberId);
        if (!map.has(key)) map.set(key, row);
    }
    return map;
}

async function lastMeasurements(memberIds) {
    if (!memberIds.length) return new Map();
    const rows = await BodyMeasurement.aggregate([
        { $match: { memberId: { $in: memberIds.map((id) => new mongoose.Types.ObjectId(String(id))) }, deletedAt: null } },
        { $group: { _id: "$memberId", last: { $max: "$measuredAt" } } },
    ]);
    return new Map(rows.map((r) => [String(r._id), r.last]));
}

/**
 * Builds the list. Exported for tests: `query` is the validated query string.
 * @returns {{ clients, total, page, pages, limit, counts, coaches, scope }}
 */
async function listClients(user, query = {}, now = new Date()) {
    const seesAll = ALL_CLIENT_ROLES.has(user.role);
    const status = seesAll ? query.status || "active" : query.status && query.status !== "all" ? query.status : "active";
    const filter = { $and: [HAS_PT_FILTER] };
    if (seesAll) {
        filter.current_couch = query.coachId || { $ne: null };
    } else {
        filter.current_couch = user.id;
    }
    const q = String(query.q || "").trim();
    if (q) {
        const or = [{ name: { $regex: escapeRegex(q), $options: "i" } }, { phone: { $regex: escapeRegex(q) } }];
        if (/^\d+$/.test(q)) or.push({ memberId: Number(q) });
        filter.$and.push({ $or: or });
    }
    const members = await Member.find(filter).select(MEMBER_FIELDS).sort({ name: 1 }).lean();
    const ids = members.map((m) => m._id);

    const [workouts, nutritions, measured] = await Promise.all([
        latestPlans(WorkoutPlan, ids),
        latestPlans(NutritionPlan, ids),
        lastMeasurements(ids),
    ]);
    const coachIds = [...new Set(members.map((m) => (m.current_couch ? String(m.current_couch) : null)).filter(Boolean))];
    const coachUsers = seesAll
        ? await User.find({ role: { $in: ["Coach", "Head Coach"] } }).select("name role").sort({ name: 1 }).lean()
        : [];
    const extraIds = coachIds.filter((id) => !coachUsers.some((u) => String(u._id) === id));
    const extraUsers = extraIds.length ? await User.find({ _id: { $in: extraIds } }).select("name role").lean() : [];
    const names = new Map([...coachUsers, ...extraUsers].map((u) => [String(u._id), u.name]));

    const allRows = members
        .map((m) => buildClientRow(m, {
            workout: workouts.get(String(m._id)),
            nutrition: nutritions.get(String(m._id)),
            lastMeasuredAt: measured.get(String(m._id)),
            coachName: m.current_couch ? names.get(String(m.current_couch)) : null,
            now,
        }));
    const rows = allRows.filter((row) => matchesStatus(row, status, now));

    // The stat cards count across active clients and those whose PT ended recently, whatever tab is open:
    // "PT ended, plans still visible" only ever applies to the latter. `total` is the active clients.
    const counts = { total: 0 };
    for (const row of allRows) {
        if (!matchesStatus(row, "recent", now)) continue;
        if (row.pt?.active) counts.total += 1;
        for (const flag of row.flags) counts[flag] = (counts[flag] || 0) + 1;
    }

    const filtered = query.flag ? rows.filter((row) => row.flags.includes(query.flag)) : rows;
    // Most urgent first: expired with visible plans, ending soon, then the rest by name.
    const rank = (row) => (row.flags.includes("pt_expired_visible") ? 0 : row.flags.includes("pt_ending") ? 1 : row.flags.includes("no_plan") ? 2 : 3);
    filtered.sort((a, b) => rank(a) - rank(b) || String(a.name).localeCompare(String(b.name)));

    const limit = query.limit || 25;
    const pages = Math.max(1, Math.ceil(filtered.length / limit));
    const page = Math.min(query.page || 1, pages);
    return {
        clients: filtered.slice((page - 1) * limit, page * limit),
        total: filtered.length,
        page,
        pages,
        limit,
        counts,
        scope: seesAll ? "all" : "mine",
        coaches: seesAll ? coachUsers.map((u) => ({ id: String(u._id), name: u.name, role: u.role })) : [],
    };
}

const list = async (req, res) => {
    try {
        const parsed = coachingClientsQuerySchema.safeParse(req.query || {});
        if (!parsed.success) return res.status(400).json({ message: parsed.error.issues[0]?.message || "Invalid filters" });
        return res.json(await listClients(req.user, parsed.data));
    } catch (error) {
        return fail(res, error);
    }
};

module.exports = { list, listClients, buildClientRow, matchesStatus, daysUntil };
