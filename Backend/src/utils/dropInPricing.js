const Tenant = require("../models/Tenant");
const Location = require("../models/Location");
const Class = require("../models/Class");

function asMoney(value, fallback = 0) {
    const n = Number(value);
    if (!Number.isFinite(n) || n < 0) return fallback;
    return Math.round(n * 100) / 100;
}

async function getTenantDropInDefaults(tenantId) {
    const tenant = await Tenant.findById(tenantId)
        .select("settings.defaultClassDropInPrice settings.defaultOpenGymDropInPrice")
        .lean();
    return {
        defaultClassDropInPrice: asMoney(tenant?.settings?.defaultClassDropInPrice, 0),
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

async function resolveClassDropInPrice(tenantId, classId) {
    const defaults = await getTenantDropInDefaults(tenantId);
    const cls = await Class.findById(classId)
        .select("name allowDropIn dropInPrice isActive")
        .lean();
    if (!cls || !cls.isActive) return { error: "Class not found" };
    if (cls.allowDropIn === false) {
        return { error: "Drop-ins are disabled for this class", code: "DROP_IN_DISABLED", class: cls };
    }
    const override = cls.dropInPrice;
    const price = override == null || override === ""
        ? defaults.defaultClassDropInPrice
        : asMoney(override, defaults.defaultClassDropInPrice);
    return {
        price,
        source: override == null || override === "" ? "default" : "class",
        defaultPrice: defaults.defaultClassDropInPrice,
        class: cls,
    };
}

module.exports = {
    asMoney,
    getTenantDropInDefaults,
    resolveOpenGymDropInPrice,
    resolveClassDropInPrice,
};
