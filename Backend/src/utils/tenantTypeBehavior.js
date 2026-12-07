/**
 * Type-driven facility behavior (replaces settings.gymMode as the source of truth).
 * Read-compat: when tenantType is missing, fall back to legacy gymMode.
 */

const LEGACY_GYM_SESSIONS = "gym_sessions";
const LEGACY_GYM = "gym";

function normalizeBehavior(behavior) {
    return {
        openGymDropIns: Boolean(behavior?.openGymDropIns),
        sessionDropIns: Boolean(behavior?.sessionDropIns),
        sessionsAndSchedule: Boolean(behavior?.sessionsAndSchedule),
    };
}

function behaviorFromLegacyGymMode(gymMode) {
    const mode = String(gymMode || "").trim().toLowerCase();
    if (mode === LEGACY_GYM_SESSIONS || mode === "gym") {
        // After rename: legacy gym_sessions AND new type key "gym" mean full gym.
        // Legacy enum "gym" (floor-only) maps to Academy-like open-gym only.
        if (mode === LEGACY_GYM_SESSIONS) {
            return normalizeBehavior({
                openGymDropIns: true,
                sessionDropIns: true,
                sessionsAndSchedule: true,
            });
        }
    }
    // Legacy "gym" (floor-only) and type key "academy" → open gym drop-ins only.
    return normalizeBehavior({
        openGymDropIns: true,
        sessionDropIns: false,
        sessionsAndSchedule: false,
    });
}

/**
 * Resolve behavior from a TenantType document or a tenant (with optional populated type).
 */
function resolveTenantBehavior(tenantOrType) {
    if (!tenantOrType) {
        return behaviorFromLegacyGymMode(LEGACY_GYM);
    }

    // Direct TenantType-like object
    if (tenantOrType.behavior && typeof tenantOrType.behavior === "object" && !tenantOrType.settings) {
        return normalizeBehavior(tenantOrType.behavior);
    }

    const typeDoc = tenantOrType.tenantTypeId;
    if (typeDoc && typeof typeDoc === "object" && typeDoc.behavior && typeof typeDoc.behavior === "object") {
        return normalizeBehavior(typeDoc.behavior);
    }

    // Type key fallback when only key is known
    const typeKey = typeDoc && typeof typeDoc === "object" ? typeDoc.key : null;
    if (typeKey === "gym") {
        return normalizeBehavior({
            openGymDropIns: true,
            sessionDropIns: true,
            sessionsAndSchedule: true,
        });
    }
    if (typeKey === "academy" || typeKey === "academies") {
        return normalizeBehavior({
            openGymDropIns: true,
            sessionDropIns: false,
            sessionsAndSchedule: false,
        });
    }

    return behaviorFromLegacyGymMode(tenantOrType.settings?.gymMode);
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

/** @deprecated Prefer allowsSessionsAndSchedule / allowsSessionDropIns */
function isGymSessionsMode(tenantOrSettings) {
    if (tenantOrSettings?.tenantTypeId || tenantOrSettings?.behavior) {
        return allowsSessionsAndSchedule(tenantOrSettings);
    }
    const settings = tenantOrSettings?.settings || tenantOrSettings || {};
    const mode = String(settings.gymMode ?? "").trim().toLowerCase();
    return mode === LEGACY_GYM_SESSIONS;
}

/**
 * Legacy gymMode string for APIs that still expose it during rollout.
 * gym_sessions ↔ full Gym type; gym ↔ Academy (floor / open-gym).
 */
function legacyGymModeFromBehavior(behavior) {
    const b = normalizeBehavior(behavior);
    if (b.sessionsAndSchedule || b.sessionDropIns) return LEGACY_GYM_SESSIONS;
    return LEGACY_GYM;
}

module.exports = {
    normalizeBehavior,
    behaviorFromLegacyGymMode,
    resolveTenantBehavior,
    allowsOpenGymDropIns,
    allowsSessionDropIns,
    allowsSessionsAndSchedule,
    isGymSessionsMode,
    legacyGymModeFromBehavior,
    LEGACY_GYM,
    LEGACY_GYM_SESSIONS,
};
