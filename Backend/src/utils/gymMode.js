/**
 * Legacy gymMode helpers — prefer tenantTypeBehavior going forward.
 * Kept so existing callers keep working during TenantType rollout.
 */

const {
    normalizeBehavior,
    allowsSessionsAndSchedule,
    allowsSessionDropIns,
    allowsOpenGymDropIns,
    resolveTenantBehavior,
} = require("./tenantTypeBehavior");

const LEGACY_GYM = "gym";
const LEGACY_GYM_SESSIONS = "gym_sessions";

/** @deprecated Use type keys gym | academy. Legacy enum values only. */
const GYM_MODES = [LEGACY_GYM, LEGACY_GYM_SESSIONS];
const DEFAULT_GYM_MODE = LEGACY_GYM;

function normalizeGymMode(value) {
    const key = String(value ?? "").trim().toLowerCase();
    if (key === "academy" || key === "academies") return DEFAULT_GYM_MODE;
    return GYM_MODES.includes(key) ? key : DEFAULT_GYM_MODE;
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
    GYM_MODES,
    DEFAULT_GYM_MODE,
    normalizeGymMode,
    isGymSessionsMode,
    // New aliases for gradual migration of callers
    allowsSessionsAndSchedule,
    allowsSessionDropIns,
    allowsOpenGymDropIns,
    resolveTenantBehavior,
    legacyGymModeFromBehavior,
    LEGACY_GYM,
    LEGACY_GYM_SESSIONS,
};
