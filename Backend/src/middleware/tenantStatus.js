const Tenant = require("../models/Tenant");
const Member = require("../models/Member");
const User = require("../models/User");
const { getEffectiveLimits, getEffectiveRoles } = require("../models/Tenant");
const { runAsPlatform } = require("../context/tenantContext");

/**
 * Middleware enforcing subscription lifecycle state:
 * - suspended / cancelled: blocks all mutations, returns 403
 * - trial: checks trialEndsAt expiry
 * - past_due: enforces read-only access (blocks POST, PUT, PATCH, DELETE)
 */
async function enforceSubscriptionStatus(req, res, next) {
    try {
        const tenantId = req.user?.tenantId;
        if (!tenantId) {
            return next();
        }

        if (!req.tenant) {
            const { populateEntitlement, attachEntitlementToReq } = require("../utils/entitlementLoader");
            const tenant = await runAsPlatform(async () =>
                populateEntitlement(Tenant.findById(tenantId))
            );
            if (!tenant) {
                const message = "Gym subscription not found.";
                return res.status(404).json({
                    error: {
                        code: "TENANT_NOT_FOUND",
                        message,
                        status: 404,
                        requestId: req.requestId,
                    },
                    code: "TENANT_NOT_FOUND",
                    message,
                });
            }
            attachEntitlementToReq(req, tenant);
        }

        const tenant = req.tenant;
        const now = new Date();

        {
            const { tenantLoginDeniedPayload } = require("../utils/tenantLoginGate");
            const denied = tenantLoginDeniedPayload(tenant);
            if (denied) {
                return res.status(denied.status).json({
                    error: {
                        code: denied.code,
                        message: denied.message,
                        status: denied.status,
                        requestId: req.requestId,
                        details: denied.details,
                    },
                    code: denied.code,
                    message: denied.message,
                });
            }
        }

        // Lifetime subscribers: perpetual access, never expire by date, period-end, or past-due
        if (tenant.billing?.cycle === "lifetime" && tenant.status === "active") {
            return next();
        }

        if (tenant.status === "trial" && tenant.trialEndsAt && new Date(tenant.trialEndsAt) < now) {
            const message = "Your trial has ended. Contact Forma support to renew your subscription.";
            return res.status(403).json({
                error: {
                    code: "TRIAL_EXPIRED",
                    message,
                    status: 403,
                    requestId: req.requestId,
                    details: { trialEndsAt: tenant.trialEndsAt },
                },
                code: "TRIAL_EXPIRED",
                message,
            });
        }

        if (tenant.status === "past_due") {
            const isMutation = ["POST", "PUT", "PATCH", "DELETE"].includes(req.method.toUpperCase());
            if (isMutation) {
                const message = "Your subscription payment is past due. Read-only mode is active until payment is settled.";
                return res.status(403).json({
                    error: {
                        code: "SUBSCRIPTION_PAST_DUE",
                        message,
                        status: 403,
                        requestId: req.requestId,
                    },
                    code: "SUBSCRIPTION_PAST_DUE",
                    message,
                });
            }
        }

        next();
    } catch (err) {
        next(err);
    }
}

/**
 * Enforces maxMembers limit at member creation time.
 */
async function enforceMemberLimit(req, res, next) {
    try {
        if (!req.tenant) {
            const { populateEntitlement, attachEntitlementToReq } = require("../utils/entitlementLoader");
            const tenant = await runAsPlatform(async () =>
                populateEntitlement(Tenant.findById(req.user.tenantId))
            );
            if (!tenant) return next();
            attachEntitlementToReq(req, tenant);
        }

        const limits = getEffectiveLimits(req.tenant, req.plan);
        if (limits.maxMembers != null) {
            const currentCount = await Member.countDocuments();
            if (currentCount >= limits.maxMembers) {
                const message = `You've reached the limit of ${limits.maxMembers} members. Remove unused records or contact platform support.`;
                return res.status(403).json({
                    error: {
                        code: "PLAN_LIMIT_REACHED",
                        message,
                        status: 403,
                        requestId: req.requestId,
                        details: {
                            limit: "maxMembers",
                            current: currentCount,
                            max: limits.maxMembers,
                        },
                    },
                    code: "PLAN_LIMIT_REACHED",
                    limit: "maxMembers",
                    current: currentCount,
                    max: limits.maxMembers,
                    message,
                });
            }
        }
        next();
    } catch (err) {
        next(err);
    }
}

/**
 * Enforces maxStaff limit and plan's allowedRoles at staff creation time.
 */
async function enforceStaffLimit(req, res, next) {
    try {
        if (!req.tenant) {
            const { populateEntitlement, attachEntitlementToReq } = require("../utils/entitlementLoader");
            const tenant = await runAsPlatform(async () =>
                populateEntitlement(Tenant.findById(req.user.tenantId))
            );
            if (!tenant) return next();
            attachEntitlementToReq(req, tenant);
        }

        if (respondIfRoleNotInPlan(req, res, req.body?.role)) return;

        // 2. Staff count limit check
        const limits = getEffectiveLimits(req.tenant, req.plan);
        if (limits.maxStaff != null) {
            const currentCount = await User.countDocuments();
            if (currentCount >= limits.maxStaff) {
                const message = `You've reached the limit of ${limits.maxStaff} staff members. Remove unused accounts or contact platform support.`;
                return res.status(403).json({
                    error: {
                        code: "PLAN_LIMIT_REACHED",
                        message,
                        status: 403,
                        requestId: req.requestId,
                        details: {
                            limit: "maxStaff",
                            current: currentCount,
                            max: limits.maxStaff,
                        },
                    },
                    code: "PLAN_LIMIT_REACHED",
                    limit: "maxStaff",
                    current: currentCount,
                    max: limits.maxStaff,
                    message,
                });
            }
        }
        next();
    } catch (err) {
        next(err);
    }
}

/**
 * Sends ROLE_NOT_IN_PLAN when the role is outside the plan plus role overrides.
 * Returns true when the response was sent.
 */
function respondIfRoleNotInPlan(req, res, requestedRole) {
    const allowedRoles = getEffectiveRoles(req.tenant, req.plan);
    if (!requestedRole || allowedRoles.length === 0 || allowedRoles.includes(requestedRole)) {
        return false;
    }

    const message = `The '${requestedRole}' role is not available for your gym. Contact your platform administrator if you need it enabled.`;
    res.status(403).json({
        error: {
            code: "ROLE_NOT_IN_PLAN",
            message,
            status: 403,
            requestId: req.requestId,
            details: {
                role: requestedRole,
                allowedRoles,
            },
        },
        code: "ROLE_NOT_IN_PLAN",
        role: requestedRole,
        allowedRoles,
        message,
    });
    return true;
}

module.exports = {
    enforceSubscriptionStatus,
    enforceMemberLimit,
    enforceStaffLimit,
    respondIfRoleNotInPlan,
};
