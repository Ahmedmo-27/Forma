/**
 * Shared hard-lock rules for gym staff login / session.
 *
 * After dunning grace ends the tenant is suspended → login rejected.
 * Platform deposit overdue (status overdue, or unpaid past graceEndsAt) also
 * blocks login. past_due during grace stays read-only via tenantStatus middleware,
 * not a login hard-lock.
 */

const SUBSCRIPTION_EXPIRED_MESSAGE =
    "Your gym's subscription has expired. Please contact Forma support or renew your plan to sign in again.";

const DEPOSIT_OVERDUE_MESSAGE =
    "Your gym's platform deposit is overdue. Please settle the deposit with Forma support to sign in again.";

const CANCELLED_MESSAGE =
    "This gym account has been cancelled. Please contact Forma support to reactivate.";

/**
 * True when a platform deposit is unpaid past its grace window.
 * Missing deposit (legacy) is never a block.
 */
function isDepositHardLocked(tenant, now = new Date()) {
    const deposit = tenant?.billing?.deposit;
    if (!deposit || deposit.status === "none" || deposit.status === "settled" || deposit.status === "waived") {
        return false;
    }
    if (deposit.status === "overdue") return true;
    if (
        (deposit.status === "pending" || deposit.status === "partial")
        && deposit.graceEndsAt
        && new Date(deposit.graceEndsAt) <= now
    ) {
        return true;
    }
    return false;
}

/**
 * @returns {{ code: string, message: string, status: number, details?: object } | null}
 */
function tenantLoginDeniedPayload(tenant, now = new Date()) {
    if (!tenant) return null;

    if (tenant.status === "cancelled") {
        return {
            code: "TENANT_CANCELLED",
            message: CANCELLED_MESSAGE,
            status: 403,
            details: { tenantStatus: "cancelled" },
        };
    }

    if (tenant.status === "suspended") {
        return {
            code: "TENANT_SUSPENDED",
            message: SUBSCRIPTION_EXPIRED_MESSAGE,
            status: 403,
            details: { tenantStatus: "suspended", reason: "subscription_expired" },
        };
    }

    if (isDepositHardLocked(tenant, now)) {
        return {
            code: "TENANT_SUSPENDED",
            message: DEPOSIT_OVERDUE_MESSAGE,
            status: 403,
            details: {
                tenantStatus: tenant.status,
                reason: "deposit_overdue",
                depositStatus: tenant.billing?.deposit?.status || null,
            },
        };
    }

    return null;
}

function isTenantLoginBlocked(tenant, now = new Date()) {
    return Boolean(tenantLoginDeniedPayload(tenant, now));
}

module.exports = {
    SUBSCRIPTION_EXPIRED_MESSAGE,
    DEPOSIT_OVERDUE_MESSAGE,
    isDepositHardLocked,
    tenantLoginDeniedPayload,
    isTenantLoginBlocked,
};
