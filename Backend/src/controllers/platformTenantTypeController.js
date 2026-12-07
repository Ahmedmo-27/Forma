const TenantType = require("../models/TenantType");
const Tenant = require("../models/Tenant");
const { writePlatformAudit } = require("../utils/audit");
const { BILLING_CURRENCY } = require("../config/currency");
const { FEATURE_BY_KEY } = require("../config/featureRegistry");
const { PERIOD_MONTHS, TYPE_KEY_PATTERN, ALL_ROLES } = require("../models/TenantType");
const { ACCESS_CATALOG } = require("../config/accessCatalog");

function normalizePrices(prices) {
    if (!Array.isArray(prices)) return [];
    const byPeriod = new Map();
    for (const raw of prices) {
        const periodMonths = Number(raw?.periodMonths);
        if (!PERIOD_MONTHS.includes(periodMonths)) continue;
        const amount = Number(raw?.amount);
        if (!Number.isFinite(amount) || amount < 0) continue;
        byPeriod.set(periodMonths, {
            periodMonths,
            amount,
            currency: BILLING_CURRENCY,
            isActive: raw?.isActive !== false,
        });
    }
    return PERIOD_MONTHS.map((periodMonths) => {
        return (
            byPeriod.get(periodMonths) || {
                periodMonths,
                amount: 0,
                currency: BILLING_CURRENCY,
                isActive: false,
            }
        );
    });
}

function normalizeBehavior(behavior = {}) {
    return {
        openGymDropIns: Boolean(behavior.openGymDropIns),
        sessionDropIns: Boolean(behavior.sessionDropIns),
        sessionsAndSchedule: Boolean(behavior.sessionsAndSchedule),
    };
}

async function unknownFeatureError(features) {
    if (features === undefined) return null;
    if (!Array.isArray(features) || features.some((key) => typeof key !== "string")) {
        return "features must be an array of feature keys";
    }
    const missing = [...new Set(features)].filter((key) => !FEATURE_BY_KEY.has(key));
    return missing.length ? `Unknown feature: ${missing.slice(0, 5).join(", ")}` : null;
}

function validateRoles(allowedRoles) {
    if (allowedRoles === undefined) return null;
    if (!Array.isArray(allowedRoles) || allowedRoles.some((r) => typeof r !== "string")) {
        return "allowedRoles must be an array of role names";
    }
    const unknown = allowedRoles.filter((r) => !ALL_ROLES.includes(r));
    return unknown.length ? `Unknown role: ${unknown.slice(0, 5).join(", ")}` : null;
}

async function listTenantTypes(_req, res) {
    try {
        const types = await TenantType.find().sort({ sortOrder: 1, name: 1 });
        res.json(types);
    } catch (err) {
        res.status(500).json({ message: "Server error", error: err.message });
    }
}

async function getTenantType(req, res) {
    try {
        const type = await TenantType.findById(req.params.id);
        if (!type) return res.status(404).json({ message: "Tenant type not found" });
        res.json(type);
    } catch (err) {
        res.status(500).json({ message: "Server error", error: err.message });
    }
}

async function getAccessCatalog(_req, res) {
    try {
        res.json({
            roles: ALL_ROLES,
            privileges: ACCESS_CATALOG.map((f) => ({
                key: f.key,
                label: f.label,
                description: f.description,
                group: f.group,
                defaultRoles: f.defaultRoles,
            })),
            periodMonths: PERIOD_MONTHS,
        });
    } catch (err) {
        res.status(500).json({ message: "Server error", error: err.message });
    }
}

async function createTenantType(req, res) {
    try {
        const {
            key,
            name,
            description,
            features,
            allowedRoles,
            defaultRoleAccess,
            limits,
            fairUseCaps,
            behavior,
            prices,
            visibility,
            featured,
            sortOrder,
        } = req.body;

        const normalizedKey = String(key || "").trim().toLowerCase();
        if (!TYPE_KEY_PATTERN.test(normalizedKey)) {
            return res.status(400).json({
                message: "Type key must be 2-32 lowercase letters, numbers, hyphens or underscores",
            });
        }
        if (!name || !String(name).trim()) {
            return res.status(400).json({ message: "name is required" });
        }
        const featureError = await unknownFeatureError(features ?? []);
        if (featureError) return res.status(400).json({ message: featureError });
        const roleError = validateRoles(allowedRoles ?? []);
        if (roleError) return res.status(400).json({ message: roleError });

        const existing = await TenantType.findOne({ key: normalizedKey });
        if (existing) {
            return res.status(400).json({ message: `Type key '${normalizedKey}' already exists` });
        }

        const type = await TenantType.create({
            key: normalizedKey,
            name: String(name).trim(),
            description: description || "",
            features: features || [],
            allowedRoles: allowedRoles || ["Owner"],
            defaultRoleAccess: defaultRoleAccess || {},
            limits: limits || { maxMembers: 500, maxStaff: 10, maxBranches: 1 },
            fairUseCaps: fairUseCaps || { storageGb: 25, whatsappMessagesMonthly: 2000 },
            behavior: normalizeBehavior(behavior),
            prices: normalizePrices(prices),
            visibility: visibility || "public",
            featured: Boolean(featured),
            sortOrder: Number(sortOrder) || 0,
            isActive: true,
            isBuiltIn: false,
        });

        await writePlatformAudit({
            action: "tenant_type_created",
            actor: req.platformUser.id,
            targetType: "tenant_type",
            targetId: type._id.toString(),
            meta: { key: type.key, name: type.name },
            req,
        });

        res.status(201).json(type);
    } catch (err) {
        res.status(400).json({ message: err.message });
    }
}

async function updateTenantType(req, res) {
    try {
        const type = await TenantType.findById(req.params.id);
        if (!type) return res.status(404).json({ message: "Tenant type not found" });

        const {
            name,
            description,
            features,
            allowedRoles,
            defaultRoleAccess,
            limits,
            fairUseCaps,
            behavior,
            prices,
            visibility,
            featured,
            sortOrder,
            isActive,
        } = req.body;

        if (name !== undefined) type.name = String(name).trim();
        if (description !== undefined) type.description = description;
        if (features !== undefined) {
            const featureError = await unknownFeatureError(features);
            if (featureError) return res.status(400).json({ message: featureError });
            type.features = features;
        }
        if (allowedRoles !== undefined) {
            const roleError = validateRoles(allowedRoles);
            if (roleError) return res.status(400).json({ message: roleError });
            type.allowedRoles = allowedRoles;
        }
        if (defaultRoleAccess !== undefined) type.defaultRoleAccess = defaultRoleAccess;
        if (limits !== undefined) type.limits = { ...type.limits?.toObject?.() || type.limits, ...limits };
        if (fairUseCaps !== undefined) {
            type.fairUseCaps = { ...type.fairUseCaps?.toObject?.() || type.fairUseCaps, ...fairUseCaps };
        }
        if (behavior !== undefined) type.behavior = normalizeBehavior(behavior);
        if (prices !== undefined) type.prices = normalizePrices(prices);
        if (visibility !== undefined) type.visibility = visibility;
        if (featured !== undefined) type.featured = Boolean(featured);
        if (sortOrder !== undefined) type.sortOrder = Number(sortOrder) || 0;
        if (isActive !== undefined) type.isActive = Boolean(isActive);

        await type.save();

        await writePlatformAudit({
            action: "tenant_type_updated",
            actor: req.platformUser.id,
            targetType: "tenant_type",
            targetId: type._id.toString(),
            meta: { key: type.key },
            req,
        });

        res.json(type);
    } catch (err) {
        res.status(400).json({ message: err.message });
    }
}

async function archiveTenantType(req, res) {
    try {
        const type = await TenantType.findById(req.params.id);
        if (!type) return res.status(404).json({ message: "Tenant type not found" });

        const activeCount = await Tenant.countDocuments({
            tenantTypeId: type._id,
            isSoftDeleted: { $ne: true },
            status: { $in: ["trial", "active", "past_due"] },
        });
        if (activeCount > 0) {
            return res.status(400).json({
                message: `Cannot archive: ${activeCount} active tenant(s) still use this type. Hide it instead or reassign tenants.`,
                activeCount,
            });
        }

        type.visibility = "archived";
        type.isActive = false;
        await type.save();

        await writePlatformAudit({
            action: "tenant_type_archived",
            actor: req.platformUser.id,
            targetType: "tenant_type",
            targetId: type._id.toString(),
            meta: { key: type.key },
            req,
        });

        res.json({ message: "Tenant type archived", type });
    } catch (err) {
        res.status(500).json({ message: "Server error", error: err.message });
    }
}

/**
 * Preview how changing a type's features would affect live tenants.
 * Live inheritance: recurring + lifetime-follow-tier tenants pick up type defaults
 * immediately; lifetime snapshot tenants keep their frozen featureSnapshot.
 */
async function getTenantTypeImpactPreview(req, res) {
    try {
        const { id } = req.params;
        const { targetFeatures = [] } = req.body;

        const type = await TenantType.findById(id);
        if (!type) return res.status(404).json({ message: "Tenant type not found" });

        const currentFeatures = new Set(type.features || []);
        const nextFeatures = new Set(Array.isArray(targetFeatures) ? targetFeatures : []);

        const featuresAdded = [...nextFeatures].filter((f) => !currentFeatures.has(f));
        const featuresRemoved = [...currentFeatures].filter((f) => !nextFeatures.has(f));

        const activeTenants = await Tenant.find({
            tenantTypeId: type._id,
            isSoftDeleted: { $ne: true },
            status: { $in: ["trial", "active", "past_due"] },
        }).select("name slug billing");

        let recurringCount = 0;
        let lifetimeFollowTierCount = 0;
        let lifetimeSnapshotCount = 0;

        for (const t of activeTenants) {
            if (t.billing?.cycle === "lifetime") {
                if (t.billing.lifetime?.entitlementPolicy === "snapshot") {
                    lifetimeSnapshotCount++;
                } else {
                    lifetimeFollowTierCount++;
                }
            } else {
                recurringCount++;
            }
        }

        const totalAffectedTenants = recurringCount + lifetimeFollowTierCount;

        res.json({
            tenantType: { id: type._id, key: type.key, name: type.name },
            featuresAdded,
            featuresRemoved,
            totalSubscribers: activeTenants.length,
            impact: {
                totalAffectedTenants,
                recurringSubscribersAffected: recurringCount,
                lifetimeFollowTierAffected: lifetimeFollowTierCount,
                lifetimeSnapshotProtected: lifetimeSnapshotCount,
            },
        });
    } catch (err) {
        res.status(500).json({ message: "Server error", error: err.message });
    }
}

module.exports = {
    listTenantTypes,
    getTenantType,
    getAccessCatalog,
    createTenantType,
    updateTenantType,
    archiveTenantType,
    getTenantTypeImpactPreview,
};
