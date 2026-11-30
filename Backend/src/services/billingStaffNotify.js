/**
 * Fan-out in-app billing reminders to Owner, General Manager, and Accountant.
 * Mirrors maintenanceReminders dedupeKey + Notification.create pattern.
 * Owner email remains on the ownerMail path; this only creates Notifications.
 */

const User = require("../models/User");
const Notification = require("../models/Notification");
const { runWithTenant, runAsPlatform } = require("../context/tenantContext");
const { resolveMembership } = require("../utils/staffMembership");
const logger = require("../utils/logger");

const BILLING_ROLES = ["Owner", "General Manager", "Accountant"];

/**
 * Active Owner / GM / Accountant user ids for a tenant.
 * Prefer membership role for the gym; fall back to root role for legacy rows.
 * Always includes tenant.ownerUserId when present.
 */
async function activeBillingStaffIds(tenantId, ownerUserId = null) {
    const ids = new Set();
    if (ownerUserId) ids.add(String(ownerUserId));

    await runWithTenant({ tenantId: String(tenantId) }, async () => {
        const users = await User.find({})
            .select("_id role memberships tenantId isBlocked")
            .lean();
        for (const user of users) {
            if (user.isBlocked) continue;
            const membership = resolveMembership(user, tenantId);
            const role = membership?.role || user.role;
            if (BILLING_ROLES.includes(role)) {
                ids.add(String(user._id));
            }
        }
    });

    // Dual-home staff whose document lives on another tenant but hold a membership here.
    await runAsPlatform(async () => {
        const extras = await User.find({
            "memberships": {
                $elemMatch: {
                    tenantId,
                    status: { $ne: "disabled" },
                    role: { $in: BILLING_ROLES },
                },
            },
            isBlocked: { $ne: true },
        })
            .select("_id")
            .lean();
        for (const user of extras) ids.add(String(user._id));
    }, { reason: "billing_staff_cross_membership" });

    return [...ids];
}

/**
 * Create one Notification per billing staff member. Duplicates in the same
 * dedupeKey window are skipped (unique index). Never throws to callers.
 * @returns {Promise<{ created: number, skipped: number }>}
 */
async function notifyBillingStaff({
    tenantId,
    tenantSlug = null,
    ownerUserId = null,
    type,
    title,
    message,
    dedupeKey,
    metadata = null,
}) {
    const result = { created: 0, skipped: 0 };
    if (!tenantId || !type || !title || !message || !dedupeKey) return result;

    try {
        const recipientIds = await activeBillingStaffIds(tenantId, ownerUserId);
        if (!recipientIds.length) return result;

        await runWithTenant({ tenantId: String(tenantId), tenantSlug }, async () => {
            for (const recipientId of recipientIds) {
                try {
                    // Shared dedupeKey per recipient via unique index (tenantId, recipient, dedupeKey).
                    await Notification.create({
                        recipient: recipientId,
                        type,
                        title,
                        message,
                        dedupeKey,
                        metadata,
                    });
                    result.created += 1;
                } catch (error) {
                    if (error?.code === 11000) {
                        result.skipped += 1;
                        continue;
                    }
                    throw error;
                }
            }
        });
    } catch (error) {
        logger.warn("billing", "Billing staff notify failed", {
            tenantId: String(tenantId),
            type,
            error: error.message,
        });
    }
    return result;
}

function notificationTypeForMailKind(kind) {
    if (kind === "payment_overdue" || kind === "account_suspended") return "subscription_overdue";
    return "subscription_reminder";
}

function titleForMailKind(kind, daysLeft) {
    if (kind === "account_suspended") return "Subscription suspended";
    if (kind === "payment_overdue") return "Subscription payment overdue";
    if (kind === "trial_ending") return "Trial ending soon";
    if (kind === "payment_reminder") {
        return daysLeft != null ? `Renewal in ${daysLeft} day${daysLeft === 1 ? "" : "s"}` : "Renewal reminder";
    }
    return "Subscription reminder";
}

module.exports = {
    BILLING_ROLES,
    activeBillingStaffIds,
    notifyBillingStaff,
    notificationTypeForMailKind,
    titleForMailKind,
};
