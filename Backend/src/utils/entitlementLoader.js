/**
 * Populate and attach tenant entitlement base (TenantType preferred, Plan fallback).
 * Legacy Basic/Gold/Platinum plans are never the base when tenantTypeId is set.
 */

async function populateEntitlement(tenantQuery) {
    if (!tenantQuery || typeof tenantQuery.populate !== "function") return tenantQuery;
    return tenantQuery.populate([
        { path: "tenantTypeId" },
        { path: "planId" },
    ]);
}

function entitlementFromTenant(tenant) {
    if (!tenant) return null;
    if (tenant.tenantTypeId && Array.isArray(tenant.tenantTypeId.features)) {
        return tenant.tenantTypeId;
    }
    if (tenant.planId && Array.isArray(tenant.planId.features)) {
        return tenant.planId;
    }
    return null;
}

/** Attach req.tenantType / req.plan for middleware compatibility. */
function attachEntitlementToReq(req, tenant) {
    const base = entitlementFromTenant(tenant);
    req.tenant = tenant;
    req.tenantType = tenant?.tenantTypeId && Array.isArray(tenant.tenantTypeId.features)
        ? tenant.tenantTypeId
        : null;
    // Keep req.plan as the type-first entitlement base for existing getEffective* callers.
    req.plan = base;
    return base;
}

module.exports = {
    populateEntitlement,
    entitlementFromTenant,
    attachEntitlementToReq,
};
