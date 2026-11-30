/**
 * Hourly job: hard-stop member deposits past settleBy and installments past dueAt
 * (no member grace). Sets paymentPlan.restriction.blockedForPayment, creates a
 * member alert, and notifies Owner / GM / Accountant via package_payment_overdue.
 */

const Tenant = require("../../models/Tenant");
const Member = require("../../models/Member");
const User = require("../../models/User");
const Notification = require("../../models/Notification");
const { runAsPlatform, runWithTenant } = require("../../context/tenantContext");
const {
    isMemberDepositOverdue,
    isMemberInstallmentOverdue,
    markDepositOverdue,
    markInstallmentOverdue,
    findOverdueInstallment,
} = require("./memberPaymentPlan");
const logger = require("../../utils/logger");

const BILLING_ROLES = ["Owner", "General Manager", "Accountant"];

async function notifyStaff({
    tenantId,
    member,
    subscription,
    dueLabel,
    kind = "deposit",
}) {
    const staff = await User.find({ role: { $in: BILLING_ROLES }, isBlocked: { $ne: true } })
        .select("_id")
        .lean();
    const subKey = String(subscription._id || subscription.subscriptionId || "sub");
    const title = kind === "installments"
        ? "Member installment overdue"
        : "Member deposit overdue";
    const message = kind === "installments"
        ? `${member.name}'s package installment was due ${dueLabel}. Check-in is blocked until settled.`
        : `${member.name}'s package deposit was due ${dueLabel}. Check-in is blocked until settled.`;
    const dedupeKey = kind === "installments"
        ? `package_installment_overdue:${subKey}:${dueLabel}`
        : `package_deposit_overdue:${subKey}:${dueLabel}`;
    let created = 0;
    for (const user of staff) {
        try {
            await Notification.create({
                recipient: user._id,
                type: "package_payment_overdue",
                title,
                message,
                member: member._id,
                dedupeKey,
                // English title/message kept for storage & English clients; NotificationBell
                // localizes from type + metadata when locale is Arabic.
                metadata: {
                    subscriptionId: subKey,
                    kind,
                    memberName: member.name || null,
                    dueAt: dueLabel || null,
                    settleBy: kind === "deposit" ? (subscription.paymentPlan?.deposit?.settleBy || null) : null,
                    balanceDue: subscription.paymentPlan?.balanceDue ?? null,
                },
            });
            created += 1;
        } catch (error) {
            if (error?.code === 11000) continue;
            throw error;
        }
    }
    return created;
}

async function processTenantPaymentPlans(tenant, now = new Date()) {
    const result = { scanned: 0, overdue: 0, alerts: 0, notifications: 0 };
    const members = await Member.find({
        "subscriptions.paymentPlan.mode": { $in: ["deposit", "installments"] },
        "subscriptions.paymentPlan.status": { $in: ["active", "overdue"] },
    }).select("name alerts subscriptions systemId memberId");

    for (const member of members) {
        let dirty = false;
        for (const sub of member.subscriptions || []) {
            result.scanned += 1;
            const plan = sub.paymentPlan;
            if (!plan || (plan.mode !== "deposit" && plan.mode !== "installments")) continue;

            const isOverdue = plan.mode === "deposit"
                ? (isMemberDepositOverdue(sub, now) || plan.status === "overdue")
                : (isMemberInstallmentOverdue(sub, now) || plan.status === "overdue");
            if (!isOverdue) continue;

            // Already flagged with an alert — still ensure blockedForPayment stays set.
            let alertId = plan.restriction?.alertId || null;
            if (!alertId) {
                member.alerts = member.alerts || [];
                if (plan.mode === "installments") {
                    const row = findOverdueInstallment(plan, now)
                        || (plan.installments || []).find((r) => r.status === "overdue");
                    const dueLabel = row?.dueAt
                        ? new Date(row.dueAt).toISOString().slice(0, 10)
                        : "n/a";
                    member.alerts.push({
                        text: `Package installment overdue — settle remaining balance (due ${dueLabel})`,
                        active: true,
                        createdBy: tenant.ownerUserId || member.createdBy || member._id,
                    });
                } else {
                    member.alerts.push({
                        text: `Package deposit overdue — settle remaining balance (due ${plan.deposit?.settleBy
                            ? new Date(plan.deposit.settleBy).toISOString().slice(0, 10)
                            : "n/a"})`,
                        active: true,
                        createdBy: tenant.ownerUserId || member.createdBy || member._id,
                    });
                }
                alertId = member.alerts[member.alerts.length - 1]._id;
                result.alerts += 1;
            }

            if (plan.mode === "deposit") {
                markDepositOverdue(sub, { alertId, now });
            } else {
                markInstallmentOverdue(sub, { alertId, now });
            }
            result.overdue += 1;
            dirty = true;

            try {
                let dueLabel;
                if (plan.mode === "installments") {
                    const row = findOverdueInstallment(plan, now)
                        || (plan.installments || []).find((r) => r.status === "overdue");
                    dueLabel = row?.dueAt
                        ? new Date(row.dueAt).toISOString().slice(0, 10)
                        : "the installment due date";
                } else {
                    dueLabel = plan.deposit?.settleBy
                        ? new Date(plan.deposit.settleBy).toISOString().slice(0, 10)
                        : "the settle-by date";
                }
                result.notifications += await notifyStaff({
                    tenantId: tenant._id,
                    member,
                    subscription: sub,
                    dueLabel,
                    kind: plan.mode,
                });
            } catch (error) {
                logger.warn("billing", "Member payment-plan notify failed", {
                    memberId: String(member._id),
                    error: error.message,
                });
            }
        }
        if (dirty) await member.save();
    }
    return result;
}

/** @deprecated Prefer processTenantPaymentPlans — kept for existing callers/tests. */
async function processTenantDeposits(tenant, now = new Date()) {
    return processTenantPaymentPlans(tenant, now);
}

async function runMemberDepositOverdue(now = new Date()) {
    const summary = { tenants: 0, scanned: 0, overdue: 0, alerts: 0, notifications: 0 };
    const tenants = await runAsPlatform(
        () => Tenant.find({
            status: { $in: ["trial", "active", "past_due"] },
            isSoftDeleted: { $ne: true },
        }).select("_id slug ownerUserId name").lean(),
        { reason: "member_deposit_overdue_tenants" }
    );

    for (const tenant of tenants) {
        summary.tenants += 1;
        try {
            const partial = await runWithTenant(
                { tenantId: String(tenant._id), tenantSlug: tenant.slug || null },
                () => processTenantPaymentPlans(tenant, now)
            );
            summary.scanned += partial.scanned;
            summary.overdue += partial.overdue;
            summary.alerts += partial.alerts;
            summary.notifications += partial.notifications;
        } catch (error) {
            logger.error("billing", "Member payment-plan overdue pass failed", {
                tenantId: String(tenant._id),
                error: error.message,
            });
        }
    }

    if (summary.overdue || summary.notifications) {
        logger.info("billing", "Member payment-plan overdue pass complete", summary);
    }
    return summary;
}

module.exports = {
    runMemberDepositOverdue,
    processTenantDeposits,
    processTenantPaymentPlans,
};
