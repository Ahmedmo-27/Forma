const mongoose = require("mongoose");
const Member = require("../../models/Member");
const User = require("../../models/User");
const TenantMetricSnapshot = require("../../models/TenantMetricSnapshot");
const Objective = require("../../models/Objective");
const ObjectiveProgress = require("../../models/ObjectiveProgress");
const Insight = require("../../models/Insight");
const PackageExceptionRequest = require("../../models/PackageExceptionRequest");
const SalesRepRequest = require("../../models/SalesRepRequest");
const CoachRepRequest = require("../../models/CoachRepRequest");
const { toPiasters } = require("./money");
const { localDateKey, addLocalDays } = require("./time");
const {
    computeDays,
    buildCohorts,
    evaluateInsights,
    windowRates,
    paceStatus,
    quietHourShare,
} = require("./metrics");
const logger = require("../../utils/logger");

const MEMBER_FIELDS = [
    "name", "systemId", "status", "source", "createdAt", "phones",
    "subscriptions", "freeze", "notes", "assignedSales",
    "pt_subscriptions", "PT_sessions", "used_PT_sessions", "PT_sessions_expDate",
].join(" ");

function memberHasLocation(member, locId) {
    return (member.subscriptions || []).some(
        (sub) => sub?.locationId && String(sub.locationId._id || sub.locationId) === locId
    );
}

function weekKey(dateKey) {
    const [y, m, d] = dateKey.split("-").map(Number);
    const utc = new Date(Date.UTC(y, m - 1, d));
    const onejan = new Date(Date.UTC(utc.getUTCFullYear(), 0, 1));
    const week = Math.ceil((((utc - onejan) / 86400000) + onejan.getUTCDay() + 1) / 7);
    return `${utc.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

async function loadPending(now) {
    const [exceptions, sales, coaches] = await Promise.all([
        PackageExceptionRequest.find({ status: "pending" }).select("createdAt").lean(),
        SalesRepRequest.find({ status: "pending" }).select("createdAt").lean(),
        CoachRepRequest.find({ status: "pending" }).select("createdAt").lean(),
    ]);
    const buckets = { total: 0, under1: 0, d1to3: 0, over3: 0 };
    for (const row of [...exceptions, ...sales, ...coaches]) {
        buckets.total += 1;
        const age = (now.getTime() - new Date(row.createdAt).getTime()) / 86400000;
        if (age > 3) buckets.over3 += 1;
        else if (age >= 1) buckets.d1to3 += 1;
        else buckets.under1 += 1;
    }
    return buckets;
}

const EMPTY_PENDING = { total: 0, under1: 0, d1to3: 0, over3: 0 };

/** Previous unique key. It allowed one row per day, so the gym-wide snapshot blocked every branch. */
const STALE_SNAPSHOT_INDEX = "tenantId_1_grain_1_localDate_1";

let rebuilding = false;

function snapshotsRebuilding() {
    return rebuilding;
}

function scopedLocationIds(locationScope) {
    if (locationScope?.mode === "one" && locationScope.locationId) {
        return [String(locationScope.locationId)];
    }
    if (locationScope?.mode === "subset" && Array.isArray(locationScope.locationIds)) {
        return locationScope.locationIds.map(String).filter(Boolean);
    }
    return [];
}

async function dropStaleSnapshotIndex() {
    const indexes = await TenantMetricSnapshot.collection.indexes();
    if (!indexes.some((index) => index.name === STALE_SNAPSHOT_INDEX)) return false;
    await TenantMetricSnapshot.collection.dropIndex(STALE_SNAPSHOT_INDEX);
    logger.info("bi", "Dropped snapshot index that blocked per-branch rows", { index: STALE_SNAPSHOT_INDEX });
    return true;
}

// Attendance lists look back 45 days from the focus day; pad one day for time zones.
const ATTENDANCE_LOOKBACK_MS = 46 * 86400000;

/** Only the check-in / PT entries the metrics read; the full userlog grows with every visit. */
function memberFactsProjection(since) {
    const projection = {};
    for (const field of MEMBER_FIELDS.split(" ")) projection[field] = 1;
    projection.userlog = {
        $filter: {
            input: { $ifNull: ["$userlog", []] },
            as: "log",
            cond: {
                $and: [
                    { $in: ["$$log.type", ["check-in", "pt-session"]] },
                    { $gte: ["$$log.createdAt", since] },
                ],
            },
        },
    };
    return projection;
}

async function loadFacts(now, { earliestDateKey } = {}) {
    const firstDay = earliestDateKey ? new Date(`${earliestDateKey}T00:00:00Z`) : now;
    const since = new Date(firstDay.getTime() - ATTENDANCE_LOOKBACK_MS);
    const members = await Member.find({}).select(memberFactsProjection(since)).lean();
    const reps = await User.find({ role: "Sales" })
        .select("monthlyTarget allowedLocationIds canAccessAllLocations role")
        .lean();
    const targetsSumPiasters = reps.reduce((sum, rep) => sum + toPiasters(rep.monthlyTarget), 0);
    const pending = await loadPending(now);
    return { members, reps, targetsSumPiasters, pending };
}

/** Branch quotas: only reps explicitly granted that location (not all-access / Owner). */
function targetsForBranch(reps, locId) {
    const id = String(locId);
    return (reps || []).reduce((sum, rep) => {
        if (rep.canAccessAllLocations === true || rep.role === "Owner") return sum;
        const allowed = (rep.allowedLocationIds || []).map((x) => String(x._id || x));
        if (!allowed.includes(id)) return sum;
        return sum + toPiasters(rep.monthlyTarget);
    }, 0);
}

async function saveCohort(cohorts, timeZone, now, locationId = null) {
    await TenantMetricSnapshot.findOneAndUpdate(
        { grain: "cohort", localDate: "cohort", locationId: locationId || null },
        {
            $set: {
                grain: "cohort",
                localDate: "cohort",
                locationId: locationId || null,
                timezone: timeZone,
                cohorts,
                metrics: {},
                jobStatus: "ok",
                computedAt: now,
            },
        },
        { upsert: true }
    );
}

async function saveDay(day, timeZone, now, locationId = null) {
    const warnings = Object.values(day.quality || {}).some((value) => Number(value) > 0);
    await TenantMetricSnapshot.findOneAndUpdate(
        { grain: "day", localDate: day.localDate, locationId: locationId || null },
        {
            $set: {
                grain: "day",
                localDate: day.localDate,
                locationId: locationId || null,
                timezone: timeZone,
                metrics: day.metrics,
                segments: day.segments,
                hours: day.hours,
                weekday: day.weekday,
                samples: day.samples,
                lists: day.lists || {},
                pending: day.pending || {},
                quality: day.quality,
                jobStatus: warnings ? "warning" : "ok",
                computedAt: now,
            },
        },
        { upsert: true, setDefaultsOnInsert: true }
    );
}

function actualFor(objective, days) {
    const window = days.filter((day) => day.localDate >= objective.startDate && day.localDate <= objective.deadline);
    const rates = windowRates(window);
    if (objective.metricKey === "renewalRate") return rates.renewalRate.value;
    if (objective.metricKey === "conversionRate") return rates.conversionRate.value;
    if (objective.metricKey === "refundRate") return rates.refundRate.value;
    if (objective.metricKey === "ptUtilization") return rates.ptUtilization.value;
    if (objective.metricKey === "medianHoursToNote") return rates.medianHoursToNote.value;
    if (objective.metricKey === "membershipSalesPiasters") return rates.membershipSalesPiasters;
    if (objective.metricKey === "quietHourShare") return quietHourShare(window).share;
    if (objective.metricKey === "churnRate") {
        const covered = window[0]?.metrics?.coveredMembers || 0;
        const churned = window.reduce((sum, day) => sum + (day.metrics?.churnEvents || 0), 0);
        return covered ? churned / covered : null;
    }
    return null;
}

async function refreshObjectives(allDays, now) {
    const objectives = await Objective.find({ archived: false });
    const cache = new Map([["all", allDays || []]]);
    for (const objective of objectives) {
        const key = objective.locationKey || "all";
        if (!cache.has(key)) {
            const { loadDays, scopeFromLocationKey } = require("../../controllers/biController");
            cache.set(key, await loadDays(400, scopeFromLocationKey(key)));
        }
        const days = cache.get(key) || [];
        const focus = days[days.length - 1];
        if (!focus) continue;
        const actual = actualFor(objective, days);
        if (actual == null) continue;
        const pace = paceStatus({
            baseline: objective.baseline,
            target: objective.target,
            actual,
            start: `${objective.startDate}T00:00:00.000Z`,
            deadline: `${objective.deadline}T00:00:00.000Z`,
            now,
            direction: objective.direction,
        });
        objective.behindStreak = pace.behind ? (objective.behindStreak || 0) + 1 : 0;
        if (!objective.archived) objective.status = pace.status;
        await objective.save();
        await ObjectiveProgress.findOneAndUpdate(
            { objectiveId: objective._id, localDate: focus.localDate },
            {
                $set: {
                    actual,
                    expected: pace.expected,
                    pace: pace.pace,
                    elapsed: pace.elapsed,
                    status: pace.status,
                    projected: pace.projected,
                },
            },
            { upsert: true }
        );
    }
}

async function refreshInsights(storedDays, locationId = null) {
    if (!storedDays.length) return [];
    const focus = storedDays[storedDays.length - 1];
    const recent = storedDays.filter((day) => day.localDate > addLocalDays(focus.localDate, -30));
    const prior = storedDays.filter((day) => day.localDate <= addLocalDays(focus.localDate, -30) && day.localDate > addLocalDays(focus.localDate, -120));
    const drafts = evaluateInsights({ focus, recentDays: recent, priorDays: prior });
    const week = weekKey(focus.localDate);
    const loc = locationId ? String(locationId) : null;
    for (const draft of drafts) {
        const ruleKey = loc ? `${draft.ruleKey}@${loc}` : draft.ruleKey;
        const existing = await Insight.findOne({ ruleKey, weekKey: week });
        if (existing) continue;
        await Insight.create({
            ...draft,
            ruleKey,
            weekKey: week,
            status: "new",
            locationId: loc,
        });
    }
    return drafts;
}

/**
 * Idempotent rebuild of the given local dates for the active tenant.
 * Passing the same dates twice overwrites the same snapshot rows.
 */
async function snapshotTenant(tenant, { dateKeys, now = new Date(), dryRun = false } = {}) {
    rebuilding = true;
    try {
        return await writeTenantSnapshots(tenant, { dateKeys, now, dryRun });
    } finally {
        rebuilding = false;
    }
}

/**
 * Branch pages read rows stamped with that location. If the stale unique index
 * rejected those rows, rebuild the dates that already exist for the whole gym.
 */
async function ensureBranchSnapshots(tenant, locationScope) {
    await dropStaleSnapshotIndex();
    const ids = scopedLocationIds(locationScope).filter((id) => mongoose.Types.ObjectId.isValid(id));
    if (!ids.length || !tenant) return false;

    const gymDates = await TenantMetricSnapshot.find({
        grain: "day",
        $or: [{ locationId: null }, { locationId: { $exists: false } }],
    }).distinct("localDate");
    const wanted = gymDates.filter((date) => date && date !== "cohort");
    if (!wanted.length) return false;

    const missing = new Set();
    for (const id of ids) {
        const oid = new mongoose.Types.ObjectId(id);
        const have = new Set(
            await TenantMetricSnapshot.find({ grain: "day", locationId: oid }).distinct("localDate")
        );
        for (const date of wanted) {
            if (!have.has(date)) missing.add(date);
        }
        const cohort = await TenantMetricSnapshot.findOne({
            grain: "cohort",
            localDate: "cohort",
            locationId: oid,
        }).select("_id").lean();
        if (!cohort) {
            const timeZone = tenant.settings?.locale?.timezone || "Africa/Cairo";
            missing.add(localDateKey(new Date(), timeZone));
        }
    }
    if (!missing.size) return false;
    await snapshotTenant(tenant, { dateKeys: [...missing].sort() });
    return true;
}

async function writeTenantSnapshots(tenant, { dateKeys, now = new Date(), dryRun = false } = {}) {
    await dropStaleSnapshotIndex();
    const timeZone = tenant.settings?.locale?.timezone || "Africa/Cairo";
    const today = localDateKey(now, timeZone);
    const keys = (dateKeys && dateKeys.length ? dateKeys : [addLocalDays(today, -1), today]).slice().sort();
    const focusDate = keys.includes(today) ? today : keys[keys.length - 1];
    const facts = await loadFacts(now, { earliestDateKey: keys[0] });
    const computed = computeDays({
        members: facts.members,
        dateKeys: keys,
        timeZone,
        now,
        focusDate,
        pending: facts.pending,
        targetsSumPiasters: facts.targetsSumPiasters,
    });
    if (dryRun) {
        return { timeZone, days: computed.days, dryRun: true };
    }
    // Tenant-wide rollup (locationId null)
    for (const day of computed.days) {
        await saveDay(day, timeZone, now, null);
    }

    // Per-branch snapshots so restricted staff can view "all" as a sum of grants
    const Location = require("../../models/Location");
    const locations = await Location.find({}).select("_id").lean();
    for (const loc of locations) {
        const locId = String(loc._id);
        const branchMembers = facts.members.filter((m) => memberHasLocation(m, locId));
        const branchMemberIds = new Set(branchMembers.map((m) => String(m._id)));
        const attendanceExtras = facts.members.filter((m) => !branchMemberIds.has(String(m._id)));
        const branchComputed = computeDays({
            members: branchMembers,
            dateKeys: keys,
            timeZone,
            now,
            focusDate,
            pending: EMPTY_PENDING,
            targetsSumPiasters: targetsForBranch(facts.reps, locId),
            deskLocationId: locId,
            attendanceExtras,
        });
        for (const day of branchComputed.days) {
            await saveDay(day, timeZone, now, loc._id);
        }
    }

    if (focusDate === today) {
        await saveCohort(buildCohorts(facts.members, now, timeZone, 12), timeZone, now, null);
        for (const loc of locations) {
            const locId = String(loc._id);
            const branchMembers = facts.members.filter((m) => memberHasLocation(m, locId));
            await saveCohort(buildCohorts(branchMembers, now, timeZone, 12), timeZone, now, loc._id);
        }
    }
    const stored = await TenantMetricSnapshot.find({
        grain: "day",
        $or: [{ locationId: null }, { locationId: { $exists: false } }],
    }).sort({ localDate: 1 }).limit(400).lean();
    await refreshObjectives(stored, now);
    await refreshInsights(stored, null);
    for (const loc of locations) {
        const branchStored = await TenantMetricSnapshot.find({
            grain: "day",
            locationId: loc._id,
        }).sort({ localDate: 1 }).limit(400).lean();
        await refreshInsights(branchStored, loc._id);
    }
    return { timeZone, days: computed.days, dryRun: false };
}

async function runDueBiSnapshots() {
    const Tenant = require("../../models/Tenant");
    const { runAsPlatform, runWithTenant } = require("../../context/tenantContext");
    const tenants = await runAsPlatform(() => Tenant.find({
        isSoftDeleted: { $ne: true },
        status: { $nin: ["suspended", "cancelled"] },
    }).select("name settings status"));
    let done = 0;
    for (const tenant of tenants) {
        try {
            await runWithTenant({ tenantId: String(tenant._id) }, () => snapshotTenant(tenant));
            done += 1;
        } catch (error) {
            logger.error("bi", "Snapshot failed", { tenantId: String(tenant._id), error: error.message });
        }
    }
    logger.info("bi", "Snapshot run finished", { tenants: done });
    return done;
}

module.exports = {
    snapshotTenant,
    ensureBranchSnapshots,
    dropStaleSnapshotIndex,
    snapshotsRebuilding,
    scopedLocationIds,
    STALE_SNAPSHOT_INDEX,
    runDueBiSnapshots,
    loadFacts,
    memberFactsProjection,
    weekKey,
    actualFor,
    refreshInsights,
};
