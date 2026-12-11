const Tenant = require("../../models/Tenant");
const Member = require("../../models/Member");
const Notification = require("../../models/Notification");
const { getEffectiveFeatures } = require("../../models/Tenant");
const { entitlementFromTenant } = require("../../utils/entitlementLoader");
const { runWithTenant, runAsPlatform } = require("../../context/tenantContext");
const { localDateKey, addLocalDays } = require("../bi/time");
const notificationService = require("../../utils/notificationService");
const logger = require("../../utils/logger");
const adherence = require("./adherence");

/**
 * Daily job: tell each coach about PT clients who have logged nothing (no workout set, no meal) for 4+ days while a
 * plan is in force (docs/COACHING_PLANS_PLAN.md §C7).
 *
 * At most one alert per member per INACTIVE_DAYS: the job skips a member who already has a recent
 * "coaching_inactive_client" notification, and each alert carries a dedupeKey (member + day) so overlapping runs
 * never create two. Registered in utils/scheduledTasks.js.
 */

const SKIPPED_TENANT_STATUSES = ["suspended", "cancelled"];
const FEATURES = ["coaching_workouts", "coaching_nutrition"];
const TYPE = "coaching_inactive_client";

function tenantHasCoaching(tenant) {
    const base = entitlementFromTenant(tenant);
    if (!base) return true;
    const features = getEffectiveFeatures(tenant, base);
    return FEATURES.some((f) => features.includes(f));
}

/** Members (ids) that already got an inactivity alert in the last INACTIVE_DAYS days. */
async function recentlyAlerted(memberIds, now) {
    const since = new Date(now.getTime() - adherence.INACTIVE_DAYS * 86400000);
    const rows = await Notification.find({ type: TYPE, member: { $in: memberIds }, createdAt: { $gte: since } }).select("member").lean();
    return new Set(rows.map((r) => String(r.member)));
}

/** One gym (call inside its tenant context). */
async function alertCurrentTenant(tenant, now = new Date()) {
    const timeZone = tenant?.settings?.locale?.timezone || "Africa/Cairo";
    const today = localDateKey(now, timeZone);
    const from = addLocalDays(today, -(adherence.INACTIVE_DAYS + 1));
    const members = await Member.find({ current_couch: { $ne: null } }).select("name current_couch").lean();
    if (!members.length) return { created: 0, skipped: 0 };

    const data = await adherence.loadCoachingData(members.map((m) => m._id), from, today);
    const alerted = await recentlyAlerted(members.map((m) => m._id), now);
    let created = 0;
    let skipped = 0;
    for (const member of members) {
        const d = data.get(String(member._id));
        if (!d || (!d.workoutPlans.length && !d.nutritionPlans.length)) continue;
        const metrics = adherence.computeAdherence({ ...d, from, to: today, today, timeZone });
        const flags = adherence.computeFlags(metrics, metrics, today);
        if (!flags.includes("no_logs_4d")) continue;
        if (alerted.has(String(member._id))) {
            skipped += 1;
            continue;
        }
        try {
            await notificationService.notifyCoachingInactiveClient({
                recipientId: member.current_couch,
                member,
                days: adherence.INACTIVE_DAYS,
                lastActivity: metrics.lastActivity,
                dedupeKey: `coaching_inactive:${String(member._id)}:${today}`,
            });
            created += 1;
        } catch (error) {
            if (error?.code === 11000) skipped += 1;
            else throw error;
        }
    }
    return { created, skipped };
}

/** Every live gym. One gym failing never blocks the rest. */
async function runCoachingInactivityAlerts(now = new Date()) {
    const tenants = await runAsPlatform(
        () => Tenant.find({ status: { $nin: SKIPPED_TENANT_STATUSES } })
            .select("_id slug planId tenantTypeId featureOverrides featureTrials billing settings.locale")
            .populate("tenantTypeId planId", "features")
            .lean(),
        { reason: "coaching_inactivity_alerts" }
    );

    const totals = { tenants: 0, created: 0, skipped: 0, failed: 0 };
    for (const tenant of tenants) {
        if (!tenantHasCoaching(tenant)) continue;
        try {
            const res = await runWithTenant({ tenantId: String(tenant._id), tenantSlug: tenant.slug }, () => alertCurrentTenant(tenant, now));
            totals.tenants += 1;
            totals.created += res.created;
            totals.skipped += res.skipped;
        } catch (error) {
            totals.failed += 1;
            logger.error("coaching", "Coaching inactivity alerts failed for tenant", { tenantId: String(tenant._id), error: error.message });
        }
    }
    if (totals.created > 0 || totals.failed > 0) logger.info("coaching", "Coaching inactivity alerts processed", totals);
    return totals;
}

module.exports = { runCoachingInactivityAlerts, alertCurrentTenant, tenantHasCoaching };
