const mongoose = require("mongoose");
const Tenant = require("../models/Tenant");
const { getEffectiveFeatures } = require("../models/Tenant");
const { runAsPlatform } = require("../context/tenantContext");
const featureSync = require("../services/featureSync");

function isPopulatedPlan(plan) {
    return Boolean(plan && Array.isArray(plan.features));
}

async function loadTenantWithPlan(tenantId) {
    return runAsPlatform(async () => {
        const { populateEntitlement } = require("../utils/entitlementLoader");
        return populateEntitlement(Tenant.findById(tenantId));
    });
}

function featureForbidden(req, res, featureKey, message) {
    return res.status(403).json({
        error: {
            code: "FEATURE_NOT_IN_PLAN",
            message,
            status: 403,
            requestId: req.requestId,
            details: { feature: featureKey },
        },
        code: "FEATURE_NOT_IN_PLAN",
        feature: featureKey,
        message,
    });
}

/**
 * Middleware that verifies the active tenant's subscription plan/type (and overrides)
 * includes the specified featureKey.
 * Runs BEFORE the RBAC authorizer.
 * Returns HTTP 403 with code FEATURE_NOT_IN_PLAN if forbidden.
 *
 * Reloads the TenantType/Plan from DB when possible so platform edits to type
 * defaults are enforced immediately (auth may still hold a stale entitlement doc).
 *
 * @param {string} featureKey
 */
function requireFeature(featureKey) {
    const middleware = async (req, res, next) => {
        try {
            const tenantId = req.user?.tenantId;
            if (!tenantId) {
                // If route is platform or unauthenticated, feature gating doesn't apply directly
                return next();
            }

            // Newly registered module keys are backfilled onto plans/types once per
            // process; wait for that so a gym never sees a module lock on a fresh deploy.
            await featureSync.ensureSynced();

            let loaded = null;
            const dbConnected = mongoose.connection.readyState === 1;
            if (dbConnected || !req.tenant || !isPopulatedPlan(req.plan)) {
                try {
                    loaded = await loadTenantWithPlan(tenantId);
                } catch (_) {
                    // Unit tests / non-ObjectId ids fall through to req.plan if present.
                    loaded = null;
                }
            }

            if (loaded) {
                const { attachEntitlementToReq } = require("../utils/entitlementLoader");
                attachEntitlementToReq(req, loaded);
            } else if (!req.tenant || !isPopulatedPlan(req.plan)) {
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

            if (!isPopulatedPlan(req.plan)) {
                return featureForbidden(
                    req,
                    res,
                    featureKey,
                    "Gym subscription entitlements are not configured."
                );
            }

            // Type-first via resolveEntitlementBase: tenantTypeId beats a stale Basic/Gold on req.plan.
            const effectiveFeatures = getEffectiveFeatures(req.tenant, req.plan);
            if (!effectiveFeatures.includes(featureKey)) {
                return featureForbidden(
                    req,
                    res,
                    featureKey,
                    "This feature is not available for your gym. Contact your platform administrator if you need it enabled."
                );
            }

            next();
        } catch (error) {
            next(error);
        }
    };
    middleware.featureKey = featureKey;
    return middleware;
}

module.exports = { requireFeature };
