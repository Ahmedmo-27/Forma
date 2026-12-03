const { resolveStaffUserByLabel } = require("./resolveStaffUserByLabel");

const COACH_ROLES = ["Coach", "Head Coach"];

/**
 * Resolve a sheet coach label to a Coach / Head Coach user id (or pending staff entry).
 * Returns null when no confident match.
 */
async function resolveCoachUserByLabel(label, options = {}) {
    return resolveStaffUserByLabel(label, COACH_ROLES, options);
}

module.exports = {
    resolveCoachUserByLabel,
    COACH_ROLES,
};
