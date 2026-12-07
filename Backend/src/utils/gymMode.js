/**
 * Legacy gymMode helpers — prefer tenantTypeBehavior going forward.
 * Kept so existing callers keep working during TenantType rollout.
 */

const {
    isGymSessionsMode,
    allowsSessionsAndSchedule,
    allowsSessionDropIns,
    allowsOpenGymDropIns,
    resolveTenantBehavior,
    legacyGymModeFromBehavior,
    LEGACY_GYM,
    LEGACY_GYM_SESSIONS,
} = require("./tenantTypeBehavior");

/** @deprecated Use type keys gym | academy. Legacy enum values only. */
const GYM_MODES = ["gym", "gym_sessions"];
const DEFAULT_GYM_MODE = "gym";

function normalizeGymMode(value) {
    const key = String(value ?? "").trim().toLowerCase();
    if (key === "academy" || key === "academies") return DEFAULT_GYM_MODE;
    return GYM_MODES.includes(key) ? key : DEFAULT_GYM_MODE;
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
