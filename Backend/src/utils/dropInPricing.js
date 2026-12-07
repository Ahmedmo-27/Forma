const Tenant = require("../models/Tenant");
const Location = require("../models/Location");
const Session = require("../models/Session");

function asMoney(value, fallback = 0) {
    const n = Number(value);
    if (!Number.isFinite(n) || n < 0) return fallback;
    return Math.round(n * 100) / 100;
}

async function getTenantDropInDefaults(tenantId) {
    const tenant = await Tenant.findById(tenantId)
        .select("settings.defaultSessionDropInPrice settings.defaultOpenGymDropInPrice")
        .lean();
    return {
        defaultSessionDropInPrice: asMoney(tenant?.settings?.defaultSessionDropInPrice, 0),
        defaultOpenGymDropInPrice: asMoney(tenant?.settings?.defaultOpenGymDropInPrice, 0),
    };
}

async function resolveOpenGymDropInPrice(tenantId, locationId) {
    const defaults = await getTenantDropInDefaults(tenantId);
    const location = await Location.findById(locationId).select("openGymDropInPrice name locationId").lean();
    if (!location) return { error: "Branch not found" };
    const override = location.openGymDropInPrice;
    const price = override == null || override === ""
        ? defaults.defaultOpenGymDropInPrice
        : asMoney(override, defaults.defaultOpenGymDropInPrice);
    return {
        price,
        source: override == null || override === "" ? "default" : "branch",
        defaultPrice: defaults.defaultOpenGymDropInPrice,
        location,
    };
}

async function resolveSessionDropInPrice(tenantId, sessionId) {
    const defaults = await getTenantDropInDefaults(tenantId);
    const cls = await Session.findById(sessionId)
        .select("name allowDropIn dropInPrice isActive")
        .lean();
    if (!cls || !cls.isActive) return { error: "Session not found" };
    if (cls.allowDropIn === false) {
        return { error: "Drop-ins are disabled for this session", code: "DROP_IN_DISABLED", session: cls };
    }
    const override = cls.dropInPrice;
    const price = override == null || override === ""
        ? defaults.defaultSessionDropInPrice
        : asMoney(override, defaults.defaultSessionDropInPrice);
    return {
        price,
        source: override == null || override === "" ? "default" : "session",
        defaultPrice: defaults.defaultSessionDropInPrice,
        session: cls,
    };
}

module.exports = {
    asMoney,
    getTenantDropInDefaults,
    resolveOpenGymDropInPrice,
    resolveSessionDropInPrice,
};
