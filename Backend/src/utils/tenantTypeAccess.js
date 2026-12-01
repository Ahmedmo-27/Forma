/**
 * Apply TenantType.defaultRoleAccess onto Tenant.roleAccess (area checklists).
 * defaultRoleAccess may contain accessCatalog feature keys or area keys.
 */

const { FEATURE_AREA, AREA_KEYS } = require("../config/roleAccess");
const AREA_SET = new Set(AREA_KEYS);

function keysToAreas(keys) {
    const areas = new Set();
    for (const raw of keys || []) {
        const key = String(raw || "").trim();
        if (!key) continue;
        if (AREA_SET.has(key)) {
            areas.add(key);
            continue;
        }
        const area = FEATURE_AREA[key];
        if (area && AREA_SET.has(area)) areas.add(area);
    }
    return [...areas];
}

/**
 * Convert type defaultRoleAccess → Tenant.roleAccess area map.
 * Roles with empty arrays are still written so GM does not fall back to all-areas.
 */
function roleAccessFromTypeDefaults(defaultRoleAccess) {
    if (!defaultRoleAccess || typeof defaultRoleAccess !== "object") return null;
    const out = {};
    let any = false;
    for (const [role, keys] of Object.entries(defaultRoleAccess)) {
        if (!Array.isArray(keys)) continue;
        out[role] = keysToAreas(keys);
        any = true;
    }
    return any ? out : null;
}

/**
 * Copy type defaults onto tenant when roleAccess is unset / empty.
 * Returns true if tenant.roleAccess was written.
 */
function applyDefaultRoleAccess(tenant, tenantType, { force = false } = {}) {
    if (!tenant || !tenantType) return false;
    const mapped = roleAccessFromTypeDefaults(tenantType.defaultRoleAccess);
    if (!mapped) return false;

    const existing = tenant.roleAccess;
    const hasExisting =
        existing &&
        typeof existing === "object" &&
        Object.keys(typeof existing.toObject === "function" ? existing.toObject() : existing).length > 0;

    if (hasExisting && !force) return false;

    tenant.roleAccess = mapped;
    if (typeof tenant.markModified === "function") tenant.markModified("roleAccess");
    return true;
}

/**
 * Feature override delta so migrating tenants keep effective features.
 * Adds keys present in currentEffective but missing from type.features into overrides.add.
 * Does not auto-remove extras the type adds (safe: never silently remove).
 */
function featureOverrideDelta(currentEffective, typeFeatures) {
    const typeSet = new Set(typeFeatures || []);
    const add = [];
    for (const key of currentEffective || []) {
        if (!typeSet.has(key)) add.push(key);
    }
    return { add };
}

module.exports = {
    keysToAreas,
    roleAccessFromTypeDefaults,
    applyDefaultRoleAccess,
    featureOverrideDelta,
    AREA_KEYS,
};
