const path = require("path");
const fs = require("fs");
const mongoose = require("mongoose");
const storageService = require("../services/storageService");
const Tenant = require("../models/Tenant");
const Member = require("../models/Member");
const User = require("../models/User");
const {
    getEffectiveFeatures,
    getEffectiveLimits,
    getEffectiveRoles,
    resolvePeriodMonths,
} = require("../models/Tenant");
const { resolveTenantBehavior } = require("../utils/tenantTypeBehavior");
const { legacyGymModeFromBehavior } = require("../utils/gymMode");
const {
    AREAS,
    CHECKLIST_ROLES,
    canEditRoleChecklist,
    normalizeAreas,
    areasWithinActor,
    plainRoleAccess,
    savedAreasFor,
} = require("../config/roleAccess");
const { effectiveAreas, roleDefaults } = require("../utils/accessControl");
const { runAsPlatform } = require("../context/tenantContext");
const { encryptSecret } = require("../utils/tenantCrypto");
const { writeAudit } = require("../utils/audit");
const { assertAllowedLogo, MIME_TO_EXT } = require("../utils/fileMagic");
const { BILLING_CURRENCY } = require("../config/currency");
const { setPackageTransferFee } = require("../utils/packageTransferFee");
const { countMonthlyWhatsAppMessages } = require("../utils/whatsappTracking");
const { publicBranding, resolveSavedPalette } = require("../utils/showcasePalette");
const { resolveFairUseLimits, DEFAULT_CAPS } = require("../utils/fairUse");
const { activeFeatureTrials, buildLockedFeatureCatalog } = require("../services/featurePlanLookup");

function sanitizeTenantResponse(tenant, plan, usage = {}) {
    const entitlement = (tenant?.tenantTypeId && Array.isArray(tenant.tenantTypeId.features))
        ? tenant.tenantTypeId
        : plan;
    const effectiveFeatures = getEffectiveFeatures(tenant, entitlement);
    const limits = getEffectiveLimits(tenant, entitlement);
    const trials = activeFeatureTrials(tenant);
    const behavior = resolveTenantBehavior(tenant);
    const periodMonths = resolvePeriodMonths(tenant);

    const isLifetime = tenant?.billing?.cycle === "lifetime";
    const lifetimeDetails = isLifetime && tenant?.billing?.lifetime ? {
        purchasedAt: tenant.billing.lifetime.purchasedAt,
        amountPaid: tenant.billing.lifetime.amountPaid,
        currency: BILLING_CURRENCY,
        entitlementPolicy: tenant.billing.lifetime.entitlementPolicy || "follow_tier",
        lifetimeTermsVersion: tenant.billing.lifetime.lifetimeTermsVersion,
        fairUseLimits: tenant.billing.lifetime.fairUseLimits || {
            storageGbLimit: DEFAULT_CAPS.storageGb,
            whatsappMessagesMonthlyLimit: DEFAULT_CAPS.whatsappMonthlyMessages,
        },
    } : null;

    const resolvedLimits = {
        ...limits,
        ...resolveFairUseLimits(tenant, entitlement),
    };

    const typeDoc = tenant?.tenantTypeId && Array.isArray(tenant.tenantTypeId.features)
        ? tenant.tenantTypeId
        : null;

    return {
        id: tenant._id,
        name: tenant.name,
        slug: tenant.slug,
        status: tenant.status,
        purpose: tenant.purpose === "showcase" ? "showcase" : "customer",
        brandingLocked: false,
        trialEndsAt: isLifetime ? null : tenant.trialEndsAt,
        currentPeriodEnd: isLifetime ? null : tenant.currentPeriodEnd,
        dunning: tenant.status === "past_due"
            ? { graceEndsAt: tenant.dunning?.graceEndsAt || null }
            : null,
        billing: {
            cycle: tenant?.billing?.cycle || "monthly",
            periodMonths,
            isLifetime,
            lifetime: lifetimeDetails,
            deposit: tenant?.billing?.deposit && tenant.billing.deposit.status
                && tenant.billing.deposit.status !== "none"
                ? {
                    status: tenant.billing.deposit.status,
                    requiredAmount: tenant.billing.deposit.requiredAmount ?? null,
                    paidAmount: tenant.billing.deposit.paidAmount ?? 0,
                    paidPercent: tenant.billing.deposit.paidPercent ?? null,
                    dueAt: tenant.billing.deposit.dueAt || null,
                    graceEndsAt: tenant.billing.deposit.graceEndsAt || null,
                    remaining: Math.max(
                        0,
                        (Number(tenant.billing.deposit.requiredAmount) || 0)
                            - (Number(tenant.billing.deposit.paidAmount) || 0)
                    ),
                }
                : null,
        },
        // Keep `plan` shape for older clients; prefer tenantType going forward.
        plan: entitlement ? {
            id: entitlement._id,
            key: entitlement.key,
            name: entitlement.name,
            allowedRoles: entitlement.allowedRoles || [],
        } : null,
        tenantType: typeDoc ? {
            id: typeDoc._id,
            key: typeDoc.key,
            name: typeDoc.name,
            behavior,
            allowedRoles: typeDoc.allowedRoles || [],
        } : null,
        effectiveFeatures,
        effectiveRoles: getEffectiveRoles(tenant, entitlement),
        activeFeatureTrials: trials,
        featureVisibility: {
            showOutOfPlan: Array.isArray(tenant.featureVisibility?.showOutOfPlan)
                ? tenant.featureVisibility.showOutOfPlan
                : [],
        },
        limits: resolvedLimits,
        effectiveLimits: resolvedLimits,
        usage: {
            members: usage.members ?? 0,
            staff: usage.staff ?? 0,
            branches: usage.branches ?? usage.branchCount ?? 0,
            storageGb: usage.storageGb ?? 0,
            whatsappMonthlyMessages: usage.whatsappMonthlyMessages ?? 0,
        },
        settings: {
            branding: publicBranding(tenant),
            locale: {
                timezone: "Africa/Cairo",
                language: "en",
                countryCode: "20",
                ...(tenant.settings?.locale || {}),
                currency: tenant.settings?.locale?.currency || BILLING_CURRENCY,
            },
            enabledActivities: tenant.settings?.enabledActivities || [
                "gym", "sessions",
            ],
            gymMode: legacyGymModeFromBehavior(behavior),
            defaultSessionDropInPrice: Number(tenant.settings?.defaultSessionDropInPrice) || 0,
            defaultOpenGymDropInPrice: Number(tenant.settings?.defaultOpenGymDropInPrice) || 0,
            whatsapp: {
                phoneNumberId: tenant.settings?.whatsapp?.phoneNumberId || null,
                businessAccountId: tenant.settings?.whatsapp?.businessAccountId || null,
                hasAccessToken: Boolean(tenant.settings?.whatsapp?.accessToken),
            },
            featureConfig: tenant.settings?.featureConfig || {},
            notifications: {
                weeklyDigest: tenant.settings?.notifications?.weeklyDigest !== false,
            },
            onboarding: {
                dismissedAt: tenant.settings?.onboarding?.dismissedAt || null,
            },
            contractTerms: tenant.settings?.contractTerms || "",
        },
        billingProfile: publicBillingProfile(tenant.billingProfile),
    };
}

const BILLING_PROFILE_FIELDS = [
    "legalName", "taxNumber", "commercialRegistration", "addressLine1", "addressLine2",
    "city", "region", "postalCode", "country", "billingEmail", "phone", "updatedAt",
];

function publicBillingProfile(profile) {
    const source = profile?.toObject?.() || profile || {};
    return Object.fromEntries(BILLING_PROFILE_FIELDS.map((key) => [key, source[key] ?? null]));
}

/**
 * GET /api/tenant/me
 * Returns current tenant details, branding, plan, effective features, and usage.
 * Secrets (like WhatsApp accessToken) are strictly never returned.
 */
const getMyTenant = async (req, res) => {
    try {
        const tenantId = req.user?.tenantId;
        if (!tenantId) {
            return res.status(400).json({ message: "No tenant context associated with this user" });
        }

        const tenant = await runAsPlatform(async () => {
            const { populateEntitlement } = require("../utils/entitlementLoader");
            return populateEntitlement(Tenant.findById(tenantId));
        });

        if (!tenant) {
            return res.status(404).json({ message: "Tenant not found" });
        }

        // Make sure newly registered feature keys were backfilled onto types/plans before
        // we report this gym's effective features.
        await require("../services/featureSync").ensureSynced();
        if (tenant.tenantTypeId?._id && mongoose.connection.readyState === 1) {
            const TenantType = require("../models/TenantType");
            const freshType = await runAsPlatform(async () => TenantType.findById(tenant.tenantTypeId._id));
            if (freshType) tenant.tenantTypeId = freshType;
        } else if (tenant.planId?._id && mongoose.connection.readyState === 1) {
            const Plan = require("../models/Plan");
            const freshPlan = await runAsPlatform(async () => Plan.findById(tenant.planId._id));
            if (freshPlan) tenant.planId = freshPlan;
        }

        const timezone = tenant.settings?.locale?.timezone || "Africa/Cairo";

        const [membersCount, staffCount, whatsappMonthlyCount] = await Promise.all([
            Member.countDocuments(),
            User.countDocuments(),
            countMonthlyWhatsAppMessages(tenantId, timezone),
        ]);

        let storageGb = 0;
        try {
            const bytes = await storageService.sumTenantBytes(tenant._id);
            storageGb = Math.round((bytes / (1024 * 1024 * 1024)) * 100) / 100;
        } catch (_) {
            storageGb = 0;
        }

        const Location = require("../models/Location");
        const branchCount = mongoose.connection.readyState === 1
            ? await Location.countDocuments({}).catch(() => 0)
            : 0;

        const entitlement = tenant.tenantTypeId || tenant.planId;
        const response = sanitizeTenantResponse(tenant, entitlement, {
            members: membersCount,
            staff: staffCount,
            branches: branchCount,
            storageGb,
            whatsappMonthlyMessages: whatsappMonthlyCount,
        });

        const accessContext = {
            roleAccess: tenant.roleAccess || null,
            planFeatures: response.effectiveFeatures,
        };
        const actor = {
            role: req.user.role,
            accessOverrides: req.user.accessOverrides,
        };
        response.roleAccess = plainRoleAccess(tenant.roleAccess) || {};
        response.roleLocationAccess = plainRoleAccess(tenant.roleLocationAccess) || {};
        response.accessCatalog = AREAS;
        response.checklistRoles = req.user.role === "Owner"
            ? CHECKLIST_ROLES
            : CHECKLIST_ROLES.filter((role) => role !== "General Manager");
        response.roleDefaults = Object.fromEntries(
            CHECKLIST_ROLES.map((role) => [role, roleDefaults(role)])
        );
        response.effectiveAccess = effectiveAreas(actor, accessContext);
        response.lockedFeatureCatalog = await buildLockedFeatureCatalog(response.effectiveFeatures);

        res.json({ ...response, tenant: response });
    } catch (error) {
        res.status(500).json({ message: "Server error", error: error.message });
    }
};

/**
 * PATCH /api/tenant/me
 * Allows Owner to update branding, locale, enabled activities, and WhatsApp credentials.
 */
const updatePackageTransferFee = async (req, res) => {
    try {
        const fee = await setPackageTransferFee(req.user?.tenantId, req.body?.packageTransferFee);
        res.json({ message: "Transfer fee updated", packageTransferFee: fee });
    } catch (error) {
        const status = Number(error.statusCode) || 500;
        res.status(status).json({ message: error.message || "Server error" });
    }
};

/**
 * GET /api/tenant/onboarding
 * Setup checklist for the owner dashboard.
 */
const getOnboarding = async (req, res) => {
    try {
        const { populateEntitlement, entitlementFromTenant } = require("../utils/entitlementLoader");
        const tenant = await runAsPlatform(() =>
            populateEntitlement(Tenant.findById(req.user.tenantId))
        );
        if (!tenant) return res.status(404).json({ message: "Tenant not found" });
        const { getOnboardingChecklist } = require("../services/onboardingService");
        res.json(await getOnboardingChecklist(tenant, entitlementFromTenant(tenant)));
    } catch (error) {
        res.status(500).json({ message: error.message || "Server error" });
    }
};

const updateMyTenantSettings = async (req, res) => {
    try {
        const tenantId = req.user?.tenantId;
        const { populateEntitlement, entitlementFromTenant } = require("../utils/entitlementLoader");
        const tenant = await runAsPlatform(async () =>
            populateEntitlement(Tenant.findById(tenantId))
        );

        if (!tenant) {
            return res.status(404).json({ message: "Tenant not found" });
        }

        const raw = req.body.settings ? { ...req.body.settings, ...req.body } : req.body;
        const {
            branding,
            locale,
            enabledActivities,
            gymMode,
            defaultSessionDropInPrice,
            defaultOpenGymDropInPrice,
            whatsapp,
            featureConfig,
            notifications,
            onboarding,
            billingProfile,
        } = raw;

        if (billingProfile && req.user.role !== "Owner") {
            return res.status(403).json({ message: "Only the gym owner can change the billing profile" });
        }

        const brandingInput = branding;

        if (brandingInput && Object.keys(brandingInput).length > 0) {
            const currentBranding = tenant.settings?.branding?.toObject?.()
                || tenant.settings?.branding
                || {};
            const nextBranding = {
                ...currentBranding,
                ...brandingInput,
            };
            if (brandingInput.logoKey === undefined) {
                nextBranding.logoKey = currentBranding.logoKey ?? null;
            }
            if (brandingInput.palette) {
                nextBranding.palette = resolveSavedPalette(currentBranding.palette, brandingInput.palette);
            } else {
                nextBranding.palette = currentBranding.palette;
            }
            if (currentBranding.savedPalette !== undefined) {
                nextBranding.savedPalette = currentBranding.savedPalette;
            }
            tenant.settings.branding = nextBranding;
            tenant.markModified("settings.branding");
        }

        if (locale) {
            const currentLocale = tenant.settings?.locale?.toObject?.() || tenant.settings?.locale || {};
            tenant.settings.locale = {
                ...currentLocale,
                ...locale,
                currency: locale.currency || currentLocale.currency || BILLING_CURRENCY,
            };
            tenant.markModified("settings.locale");
        }

        if (Array.isArray(enabledActivities)) {
            tenant.settings.enabledActivities = enabledActivities;
            tenant.markModified("settings.enabledActivities");
        }

        if (gymMode !== undefined && gymMode !== null && gymMode !== "") {
            const { normalizeGymMode } = require("../utils/gymMode");
            tenant.settings.gymMode = normalizeGymMode(gymMode);
            tenant.markModified("settings.gymMode");
        }

        if (defaultSessionDropInPrice !== undefined && defaultSessionDropInPrice !== null && defaultSessionDropInPrice !== "") {
            const n = Number(defaultSessionDropInPrice);
            if (!Number.isFinite(n) || n < 0) {
                return res.status(400).json({ message: "Enter a valid default session drop-in price" });
            }
            tenant.settings.defaultSessionDropInPrice = n;
            tenant.markModified("settings.defaultSessionDropInPrice");
        }
        if (defaultOpenGymDropInPrice !== undefined && defaultOpenGymDropInPrice !== null && defaultOpenGymDropInPrice !== "") {
            const n = Number(defaultOpenGymDropInPrice);
            if (!Number.isFinite(n) || n < 0) {
                return res.status(400).json({ message: "Enter a valid default open-gym drop-in price" });
            }
            tenant.settings.defaultOpenGymDropInPrice = n;
            tenant.markModified("settings.defaultOpenGymDropInPrice");
        }

        if (whatsapp) {
            if (whatsapp.phoneNumberId !== undefined) {
                tenant.settings.whatsapp.phoneNumberId = whatsapp.phoneNumberId;
            }
            if (whatsapp.businessAccountId !== undefined) {
                tenant.settings.whatsapp.businessAccountId = whatsapp.businessAccountId;
            }
            if (whatsapp.accessToken) {
                tenant.settings.whatsapp.accessToken = encryptSecret(whatsapp.accessToken);
            }
            tenant.markModified("settings.whatsapp");
        }

        if (featureConfig) {
            tenant.settings.featureConfig = {
                ...tenant.settings.featureConfig,
                ...featureConfig,
            };
            tenant.markModified("settings.featureConfig");
        }

        if (raw.packageTransferFee != null && raw.packageTransferFee !== "") {
            const fee = Number(raw.packageTransferFee);
            if (!Number.isFinite(fee) || fee < 0) {
                return res.status(400).json({ message: "Enter a valid transfer fee" });
            }
            tenant.settings.packageTransferFee = fee;
        }

        if (notifications && typeof notifications.weeklyDigest === "boolean") {
            tenant.set("settings.notifications.weeklyDigest", notifications.weeklyDigest);
        }

        if (onboarding && typeof onboarding.dismissed === "boolean") {
            tenant.set("settings.onboarding.dismissedAt", onboarding.dismissed ? new Date() : null);
        }

        if (typeof raw.contractTerms === "string") {
            tenant.set("settings.contractTerms", raw.contractTerms);
        }

        let billingProfileChanged = [];
        if (billingProfile) {
            const current = tenant.billingProfile?.toObject?.() || tenant.billingProfile || {};
            billingProfileChanged = Object.keys(billingProfile).filter(
                (key) => billingProfile[key] !== undefined && (current[key] ?? null) !== billingProfile[key]
            );
            const next = { ...current };
            for (const key of billingProfileChanged) next[key] = billingProfile[key];
            next.updatedAt = new Date();
            tenant.billingProfile = next;
            tenant.markModified("billingProfile");
        }

        tenant.markModified("settings");

        await runAsPlatform(async () => {
            await tenant.save();
        });

        await writeAudit({
            action: "phone_privacy_updated",
            actor: req.user.id,
            actorRole: req.user.role,
            targetType: "tenant",
            targetId: tenant._id.toString(),
            meta: { updatedSettings: Object.keys(req.body) },
            req,
        });
        if (billingProfileChanged.length) {
            await writeAudit({
                action: "tenant_billing_profile_updated",
                actor: req.user.id,
                actorRole: req.user.role,
                targetType: "tenant",
                targetId: tenant._id.toString(),
                meta: { fields: billingProfileChanged },
                req,
            });
        }

        const [membersCount, staffCount] = await Promise.all([
            Member.countDocuments(),
            User.countDocuments(),
        ]);

        const response = sanitizeTenantResponse(tenant, entitlementFromTenant(tenant), {
            members: membersCount,
            staff: staffCount,
        });

        res.json({
            message: "Tenant settings updated successfully",
            tenant: response,
        });
    } catch (error) {
        res.status(500).json({ message: "Server error", error: error.message });
    }
};

/**
 * POST /api/tenant/me/logo
 * Allows Owner to upload tenant logo via StorageService.
 */
const uploadTenantLogo = async (req, res) => {
    try {
        if (!req.file) {
            return res.status(400).json({ message: "Logo file is required" });
        }

        const tenantId = req.user?.tenantId;
        const { populateEntitlement, entitlementFromTenant } = require("../utils/entitlementLoader");
        const tenant = await runAsPlatform(async () =>
            populateEntitlement(Tenant.findById(tenantId))
        );

        if (!tenant) {
            return res.status(404).json({ message: "Tenant not found" });
        }

        let filename = req.file.filename;
        try {
            const mime = await assertAllowedLogo(req.file);
            const exts = MIME_TO_EXT[mime] || [];
            if (exts.length && !exts.some((ext) => filename.toLowerCase().endsWith(ext))) {
                const nextName = `${filename.replace(/\.[^.]+$/, "")}${exts[0]}`;
                if (req.file.path) {
                    const nextPath = path.join(path.dirname(req.file.path), nextName);
                    await fs.promises.rename(req.file.path, nextPath);
                    req.file.path = nextPath;
                }
                req.file.filename = nextName;
                filename = nextName;
            }
            await storageService.persistUpload(tenantId, req.file);
        } catch (err) {
            if (req.file?.path) fs.unlink(req.file.path, () => {});
            const status = err.statusCode || 500;
            return res.status(status).json({ message: err.message || "Logo upload failed" });
        }

        const oldLogoKey = tenant.settings?.branding?.logoKey || null;
        const oldFilename = oldLogoKey ? path.basename(oldLogoKey) : null;

        if (!tenant.settings) tenant.settings = {};
        if (!tenant.settings.branding) tenant.settings.branding = {};
        tenant.settings.branding.logoKey = filename;
        tenant.markModified("settings.branding");

        await runAsPlatform(async () => {
            await Tenant.updateOne(
                { _id: tenant._id },
                { $set: { "settings.branding.logoKey": filename } }
            );
        });

        if (oldFilename && oldFilename !== filename) {
            await storageService.deleteFile(tenantId, oldFilename);
        }

        res.json({
            message: "Logo uploaded successfully",
            logoKey: filename,
            filename,
            url: `/uploads/${filename}`,
            tenant: sanitizeTenantResponse(tenant, entitlementFromTenant(tenant)),
        });
    } catch (error) {
        res.status(500).json({ message: "Server error", error: error.message });
    }
};

const updateRoleAccess = async (req, res) => {
    try {
        const role = decodeURIComponent(req.params.role || "");
        if (!canEditRoleChecklist(req.user, role)) {
            return res.status(403).json({ message: "You cannot change this role's access" });
        }

        const parsed = normalizeAreas(req.body?.areas);
        if (parsed.error) return res.status(400).json({ message: parsed.error });

        const { populateEntitlement, entitlementFromTenant } = require("../utils/entitlementLoader");
        const tenant = await runAsPlatform(async () =>
            populateEntitlement(Tenant.findById(req.user.tenantId))
        );
        if (!tenant) return res.status(404).json({ message: "Tenant not found" });

        let areas = parsed.areas;
        if (req.user.role !== "Owner") {
            const actorAreasList = effectiveAreas(req.user, {
                roleAccess: tenant.roleAccess || null,
                planFeatures: getEffectiveFeatures(tenant, entitlementFromTenant(tenant)),
            });
            const previous = savedAreasFor(tenant.roleAccess, role) || roleDefaults(role);
            const added = areas.filter((key) => !previous.includes(key));
            const limited = areasWithinActor(added, actorAreasList);
            if (limited.error) return res.status(403).json({ message: limited.error });
        }

        const next = { ...(plainRoleAccess(tenant.roleAccess) || {}) };
        next[role] = areas;
        tenant.roleAccess = next;
        tenant.markModified("roleAccess");

        let nextRoleLocations = plainRoleAccess(tenant.roleLocationAccess) || {};
        if (Array.isArray(req.body?.locationIds) && (req.user.role === "Owner" || req.user.role === "General Manager")) {
            const mongoose = require("mongoose");
            const Location = require("../models/Location");
            const ids = req.body.locationIds.map((id) => String(id || "").trim()).filter(Boolean);
            if (ids.some((id) => !mongoose.Types.ObjectId.isValid(id))) {
                return res.status(400).json({ message: "locationIds must be valid location ids" });
            }
            if (ids.length) {
                const found = await Location.find({ _id: { $in: ids } }).select("_id").lean();
                if (found.length !== ids.length) {
                    return res.status(400).json({ message: "One or more locations were not found" });
                }
            }
            // Empty array = all locations (no role restriction); explicit ids = default subset
            nextRoleLocations = { ...nextRoleLocations, [role]: ids };
            tenant.roleLocationAccess = nextRoleLocations;
            tenant.markModified("roleLocationAccess");
        }

        await runAsPlatform(async () => {
            await tenant.save();
        });

        await writeAudit({
            action: "role_access_updated",
            actor: req.user.id,
            actorRole: req.user.role,
            targetType: "tenant",
            targetId: tenant._id,
            meta: { role, areas, locationIds: nextRoleLocations[role] },
            req,
        });

        res.json({
            message: "Role access updated",
            role,
            areas,
            roleAccess: next,
            roleLocationAccess: nextRoleLocations,
            locationIds: nextRoleLocations[role] || [],
        });
    } catch (error) {
        res.status(500).json({ message: "Server error", error: error.message });
    }
};

module.exports = {
    getMyTenant,
    getOnboarding,
    updateMyTenantSettings,
    updatePackageTransferFee,
    uploadTenantLogo,
    updateRoleAccess,
    sanitizeTenantResponse,
};
