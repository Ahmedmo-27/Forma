/**
 * Facility behavior comes from the tenant's TenantType (Gym, Academy, …) and nothing else.
 * A tenant whose type is not loaded or not set gets no sessions and no drop-ins.
 */

const NO_BEHAVIOR = Object.freeze({
    openGymDropIns: false,
    sessionDropIns: false,
    sessionsAndSchedule: false,
});

function normalizeBehavior(behavior) {
    return {
        openGymDropIns: Boolean(behavior?.openGymDropIns),
        sessionDropIns: Boolean(behavior?.sessionDropIns),
        sessionsAndSchedule: Boolean(behavior?.sessionsAndSchedule),
    };
}

/**
 * Resolve behavior from a TenantType document, or from a tenant whose tenantTypeId is populated.
 */
function resolveTenantBehavior(tenantOrType) {
    if (!tenantOrType) return { ...NO_BEHAVIOR };

    // A TenantType itself
    if (tenantOrType.behavior && typeof tenantOrType.behavior === "object" && !tenantOrType.settings) {
        return normalizeBehavior(tenantOrType.behavior);
    }

    const typeDoc = tenantOrType.tenantTypeId;
    if (typeDoc && typeof typeDoc === "object" && typeDoc.behavior && typeof typeDoc.behavior === "object") {
        return normalizeBehavior(typeDoc.behavior);
    }
    return { ...NO_BEHAVIOR };
}

function allowsOpenGymDropIns(tenantOrType) {
    return resolveTenantBehavior(tenantOrType).openGymDropIns;
}

function allowsSessionDropIns(tenantOrType) {
    return resolveTenantBehavior(tenantOrType).sessionDropIns;
}

function allowsSessionsAndSchedule(tenantOrType) {
    return resolveTenantBehavior(tenantOrType).sessionsAndSchedule;
}

/** Load a tenant with its TenantType populated. `extraSelect` adds other tenant fields. */
async function loadTenantBehavior(tenantId, extraSelect = "") {
    const Tenant = require("../models/Tenant");
    return Tenant.findById(tenantId)
        .select(`tenantTypeId ${extraSelect}`.trim())
        .populate("tenantTypeId", "key behavior")
        .lean();
}

/** True when the tenant's type runs sessions and the schedule. */
async function tenantAllowsSessions(tenantId) {
    return allowsSessionsAndSchedule(await loadTenantBehavior(tenantId));
}

module.exports = {
    normalizeBehavior,
    resolveTenantBehavior,
    allowsOpenGymDropIns,
    allowsSessionDropIns,
    allowsSessionsAndSchedule,
    loadTenantBehavior,
    tenantAllowsSessions,
};
