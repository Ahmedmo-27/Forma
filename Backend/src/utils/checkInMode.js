/**
 * How members check in: the gym sets a default (Tenant.settings.defaultCheckInMode)
 * and each branch either follows it (Location.checkInMode = null) or overrides it.
 *
 * QR           the desk scans the member's QR code.
 * ACCESS_CARD  members tap a physical card on the branch reader. A QR scan of
 *              the member's code is refused there so every visit goes through
 *              the card log; staff may still override, and PT is not affected.
 */
const Location = require("../models/Location");
const Tenant = require("../models/Tenant");

const QR = "QR";
const ACCESS_CARD = "ACCESS_CARD";
const CHECK_IN_MODES = [QR, ACCESS_CARD];

const ACCESS_CARD_MODE_PAYLOAD = Object.freeze({
    code: "CHECKIN_MODE_ACCESS_CARD",
    message: "This branch uses access cards. Ask the member to tap their card on the reader.",
});

/** A stored mode, or null when the value is empty or unknown. */
function normalizeMode(value) {
    const mode = String(value ?? "").trim().toUpperCase();
    return CHECK_IN_MODES.includes(mode) ? mode : null;
}

/** The gym's default mode; QR when the gym never chose one. */
function defaultModeFromTenant(tenant) {
    return normalizeMode(tenant?.settings?.defaultCheckInMode) || QR;
}

async function tenantDefaultCheckInMode(tenantId) {
    if (!tenantId) return QR;
    const tenant = await Tenant.findById(tenantId).select("settings.defaultCheckInMode").lean();
    return defaultModeFromTenant(tenant);
}

/** The branch's own choice wins; a branch with none follows the gym default. */
function effectiveCheckInMode(location, defaultMode = QR) {
    return normalizeMode(location?.checkInMode) || normalizeMode(defaultMode) || QR;
}

/** The branch the request is about; a gym with one branch uses that branch. */
async function resolveModeLocation(locationId) {
    if (locationId) {
        return Location.findById(locationId).select("checkInMode tenantId").lean();
    }
    const branches = await Location.find({}).select("checkInMode tenantId").limit(2).lean();
    return branches.length === 1 ? branches[0] : null;
}

/**
 * The mode a branch checks in with. With no single branch to look at (several
 * branches and no locationId) the gym default applies.
 */
async function branchCheckInMode(locationId, tenantId = null) {
    const location = await resolveModeLocation(locationId);
    if (normalizeMode(location?.checkInMode)) return normalizeMode(location.checkInMode);
    return tenantDefaultCheckInMode(location?.tenantId || tenantId);
}

function isStaffOverride(req) {
    const value = req?.body?.override;
    return value === true || value === "true";
}

/**
 * Refusal payload when a member's QR scan reaches an access-card branch, else null.
 * Card taps (req.cardCheckIn), staff overrides, PT and non-QR check-ins pass.
 */
async function qrCheckInBlocked(req, { locationId = null, type = null } = {}) {
    if (req?.cardCheckIn) return null;
    if (req?.checkInSource !== "qr" && req?.body?.source !== "qr") return null;
    if (isStaffOverride(req)) return null;
    if (type === "pt") return null;
    const tenantId = req?.tenant?._id || req?.user?.tenantId || null;
    const mode = await branchCheckInMode(locationId, tenantId);
    return mode === ACCESS_CARD ? { ...ACCESS_CARD_MODE_PAYLOAD } : null;
}

module.exports = {
    QR,
    ACCESS_CARD,
    CHECK_IN_MODES,
    ACCESS_CARD_MODE_PAYLOAD,
    normalizeMode,
    defaultModeFromTenant,
    tenantDefaultCheckInMode,
    effectiveCheckInMode,
    branchCheckInMode,
    qrCheckInBlocked,
};
