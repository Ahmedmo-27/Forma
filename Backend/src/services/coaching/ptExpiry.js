/**
 * Daily job: hide coaching plans from the member app once the member's PT period has ended
 * (docs/COACHING_PLANS_PLAN.md §6.2).
 *
 * For every published plan that the member can see (`visibleToMember`) and that a coach has not manually unhidden
 * (`manuallyUnhidden`), when the member has no active PT period: visibleToMember=false, hiddenReason "pt_expired",
 * hiddenAt now, and an audit row `coaching_plan_auto_hidden`.
 *   - Gyms with settings.coaching.allowPlansWithoutActivePt are skipped.
 *   - A renewal never unhides old plans; the coach decides.
 *   - Idempotent: a hidden plan no longer matches. `dryRun` reports without writing.
 */
const Tenant = require("../../models/Tenant");
const Member = require("../../models/Member");
const WorkoutPlan = require("../../models/WorkoutPlan");
const NutritionPlan = require("../../models/NutritionPlan");
const { activePtSubscription, PT_MEMBER_FIELDS } = require("../../utils/coachingAccess");
const { runAsPlatform, runWithTenant } = require("../../context/tenantContext");
const auditLog = require("../../utils/audit");
const logger = require("../../utils/logger");

const SYSTEM_ACTOR = "000000000000000000000000";
const KINDS = [
    ["workout", WorkoutPlan],
    ["nutrition", NutritionPlan],
];
const CANDIDATE = { status: "published", visibleToMember: true, manuallyUnhidden: { $ne: true } };

/** Runs inside one tenant's context. @returns {{ checked, hidden, planIds }} */
async function hideExpiredPlansForTenant({ now = new Date(), dryRun = false } = {}) {
    const summary = { checked: 0, hidden: 0, planIds: [] };
    for (const [kind, Model] of KINDS) {
        const plans = await Model.find(CANDIDATE).select("_id memberId title ptSubscriptionId").lean();
        if (!plans.length) continue;
        summary.checked += plans.length;
        const memberIds = [...new Set(plans.map((p) => String(p.memberId)))];
        const members = await Member.find({ _id: { $in: memberIds } }).select(PT_MEMBER_FIELDS).lean();
        const hasActivePt = new Map(members.map((m) => [String(m._id), Boolean(activePtSubscription(m, now))]));
        for (const plan of plans) {
            // A member that no longer exists has no PT either.
            if (hasActivePt.get(String(plan.memberId))) continue;
            summary.planIds.push(String(plan._id));
            if (dryRun) {
                summary.hidden += 1;
                continue;
            }
            const result = await Model.updateOne(
                { _id: plan._id, ...CANDIDATE },
                { $set: { visibleToMember: false, hiddenReason: "pt_expired", hiddenAt: now, hiddenBy: null, hiddenNote: null } }
            );
            if (!result || (result.modifiedCount ?? result.nModified ?? 0) === 0) continue;
            summary.hidden += 1;
            await auditLog.writeAudit({
                action: "coaching_plan_auto_hidden",
                actor: SYSTEM_ACTOR,
                actorRole: "system",
                targetType: "coaching_plan",
                targetId: plan._id,
                meta: { kind, title: plan.title, memberId: String(plan.memberId), reason: "pt_expired" },
            });
        }
    }
    return summary;
}

/** Every gym, each in its own tenant context. */
async function runPtExpiry({ now = new Date(), dryRun = false } = {}) {
    const total = { tenants: 0, skipped: 0, checked: 0, hidden: 0 };
    const tenants = await runAsPlatform(
        () => Tenant.find({}).select("_id slug settings.coaching").lean(),
        { reason: "coaching_pt_expiry_tenants" }
    );
    for (const tenant of tenants) {
        if (tenant?.settings?.coaching?.allowPlansWithoutActivePt) {
            total.skipped += 1;
            continue;
        }
        total.tenants += 1;
        try {
            const result = await runWithTenant(
                { tenantId: String(tenant._id), tenantSlug: tenant.slug || null },
                () => hideExpiredPlansForTenant({ now, dryRun })
            );
            total.checked += result.checked;
            total.hidden += result.hidden;
        } catch (error) {
            logger.error("coaching", "PT-expiry pass failed", { tenantId: String(tenant._id), error: error.message });
        }
    }
    if (total.hidden) logger.info("coaching", "PT-expiry pass hid plans", { ...total, dryRun });
    return total;
}

module.exports = { runPtExpiry, hideExpiredPlansForTenant, SYSTEM_ACTOR };
