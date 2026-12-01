/**
 * Type-driven facility behavior (replaces settings.gymMode as the source of truth).
 * Read-compat: when tenantType is missing, fall back to legacy gymMode.
 */

const LEGACY_GYM_CLASSES = "gym_classes";
const LEGACY_GYM = "gym";

function normalizeBehavior(behavior) {
    return {
        openGymDropIns: Boolean(behavior?.openGymDropIns),
        classDropIns: Boolean(behavior?.classDropIns),
        classesAndSchedule: Boolean(behavior?.classesAndSchedule),
    };
}

function behaviorFromLegacyGymMode(gymMode) {
    const mode = String(gymMode || "").trim().toLowerCase();
    if (mode === LEGACY_GYM_CLASSES || mode === "gym") {
        // After rename: legacy gym_classes AND new type key "gym" mean full gym.
        // Legacy enum "gym" (floor-only) maps to Academy-like open-gym only.
        if (mode === LEGACY_GYM_CLASSES) {
            return normalizeBehavior({
                openGymDropIns: true,
                classDropIns: true,
                classesAndSchedule: true,
            });
        }
    }
    // Legacy "gym" (floor-only) and type key "academy" → open gym drop-ins only.
    return normalizeBehavior({
        openGymDropIns: true,
        classDropIns: false,
        classesAndSchedule: false,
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
            classDropIns: true,
            classesAndSchedule: true,
        });
    }
    if (typeKey === "academy" || typeKey === "academies") {
        return normalizeBehavior({
            openGymDropIns: true,
            classDropIns: false,
            classesAndSchedule: false,
        });
    }

    return behaviorFromLegacyGymMode(tenantOrType.settings?.gymMode);
}

function allowsOpenGymDropIns(tenantOrType) {
    return resolveTenantBehavior(tenantOrType).openGymDropIns;
}

function allowsClassDropIns(tenantOrType) {
    return resolveTenantBehavior(tenantOrType).classDropIns;
}

function allowsClassesAndSchedule(tenantOrType) {
    return resolveTenantBehavior(tenantOrType).classesAndSchedule;
}

/** @deprecated Prefer allowsClassesAndSchedule / allowsClassDropIns */
function isGymClassesMode(tenantOrSettings) {
    if (tenantOrSettings?.tenantTypeId || tenantOrSettings?.behavior) {
        return allowsClassesAndSchedule(tenantOrSettings);
    }
    const settings = tenantOrSettings?.settings || tenantOrSettings || {};
    const mode = String(settings.gymMode ?? "").trim().toLowerCase();
    return mode === LEGACY_GYM_CLASSES;
}

/**
 * Legacy gymMode string for APIs that still expose it during rollout.
 * gym_classes ↔ full Gym type; gym ↔ Academy (floor / open-gym).
 */
function legacyGymModeFromBehavior(behavior) {
    const b = normalizeBehavior(behavior);
    if (b.classesAndSchedule || b.classDropIns) return LEGACY_GYM_CLASSES;
    return LEGACY_GYM;
}

module.exports = {
    normalizeBehavior,
    behaviorFromLegacyGymMode,
    resolveTenantBehavior,
    allowsOpenGymDropIns,
    allowsClassDropIns,
    allowsClassesAndSchedule,
    isGymClassesMode,
    legacyGymModeFromBehavior,
    LEGACY_GYM,
    LEGACY_GYM_CLASSES,
};
