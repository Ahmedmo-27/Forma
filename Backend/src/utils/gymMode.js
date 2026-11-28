/** Tenant facility mode: floor-only gym vs gym that also runs classes. */
const GYM_MODES = ["gym", "gym_classes"];
const DEFAULT_GYM_MODE = "gym";

function normalizeGymMode(value) {
    const key = String(value ?? "").trim().toLowerCase();
    return GYM_MODES.includes(key) ? key : DEFAULT_GYM_MODE;
}

function isGymClassesMode(tenantOrSettings) {
    const settings = tenantOrSettings?.settings || tenantOrSettings || {};
    return normalizeGymMode(settings.gymMode) === "gym_classes";
}

module.exports = {
    GYM_MODES,
    DEFAULT_GYM_MODE,
    normalizeGymMode,
    isGymClassesMode,
};
