const crypto = require("crypto");
const mongoose = require("mongoose");
const Tenant = require("../models/Tenant");
const { getEffectiveFeatures, getEffectiveLimits } = require("../models/Tenant");
const User = require("../models/User");
const AuditLog = require("../models/AuditLog");
const logger = require("../utils/logger");
const { groupFeaturesFor, diffConfirmedFeatures, syncLegacyFields } = require("../utils/accessControl");
const passwordUtils = require("../utils/passwordUtils");
const identityUniqueness = require("../utils/identityUniqueness");
const { invalidateAuthContext } = require("../middleware/authContextCache");
const passwordSetup = require("../services/passwordSetupService");
const { issueAndSendInvite } = require("../services/staffInviteService");
const { runWithTenant } = require("../context/tenantContext");
const { resolveUsername } = require("../utils/username");
const {
    applyLocationAccessToUser,
    defaultLocationFieldsForRole,
} = require("../utils/userLocationAccess");
const { toIdStrings, userHasAllLocations } = require("../utils/locationScope");

const GYM_ROLES = [
    "Owner",
    "General Manager",
    "Receptionist",
    "Coach",
    "Head Coach",
    "Accountant",
    "Sales",
    "Sales Manager",
    "Retail",
];

const CREATABLE_ROLES = GYM_ROLES.filter((role) => role !== "Owner");

function isObjectId(value) {
    if (!mongoose.Types.ObjectId.isValid(value)) return false;
    return String(new mongoose.Types.ObjectId(value)) === String(value);
}

function platformActor(req) {
    return { role: "Owner", id: `platform:${req.platformUser.id}` };
}

function serializeStaff(user, ownerId, tenantId = null) {
    const { withMembershipContext } = require("../utils/staffMembership");
    const view = tenantId
        ? (withMembershipContext(user, tenantId) || user)
        : user;
    const canAccessAll = userHasAllLocations(view);
    return {
        _id: view._id,
        name: view.name,
        email: view.email,
        username: view.username || "",
        mobile_number: view.mobile_number || "",
        role: view.role,
        isPrimaryOwner: ownerId ? String(view._id) === String(ownerId) : false,
        canAccessAllLocations: canAccessAll,
        allowedLocationIds: canAccessAll ? [] : toIdStrings(view.allowedLocationIds),
    };
}

async function findTenant(id) {
    if (!isObjectId(id)) return null;
    const { populateEntitlement } = require("../utils/entitlementLoader");
    return populateEntitlement(
        Tenant.findById(id).select(
            "ownerUserId roleAccess planId tenantTypeId featureOverrides billing slug limitOverrides name"
        )
    );
}

/**
 * The same type/plan and role-access context a gym owner sees, so a platform editor
 * greys out areas the gym's type has switched off and diffs against real defaults.
 */
function accessContextFor(tenant) {
    const { entitlementFromTenant } = require("../utils/entitlementLoader");
    const entitlement = entitlementFromTenant(tenant);
    return {
        roleAccess: tenant?.roleAccess || null,
        planFeatures: entitlement ? getEffectiveFeatures(tenant, entitlement) : null,
    };
}

async function findStaff(tenantId, userId) {
    if (!isObjectId(userId)) return null;
    const { staffScopeFilter } = require("../utils/staffMembership");
    const { runAsPlatform } = require("../context/tenantContext");
    return runAsPlatform(
        () => User.findOne(staffScopeFilter(tenantId, { _id: userId })).select(
            "name email username mobile_number role abilities canViewPhones featureAccess accessOverrides password tokenVersion allowedLocationIds canAccessAllLocations phoneKey tenantId memberships"
        ),
        { reason: "platform find dual-aware staff" }
    );
}

function staffQuotaSnapshot(tenant, staffCount) {
    const { entitlementFromTenant } = require("../utils/entitlementLoader");
    const entitlement = entitlementFromTenant(tenant);
    const limits = getEffectiveLimits(tenant, entitlement);
    const maxStaff = limits.maxStaff != null ? limits.maxStaff : 10;
    const overStaffQuota = maxStaff > 0 && staffCount > maxStaff;
    return {
        current: staffCount,
        max: maxStaff,
        overStaffQuota,
        staffQuotaWarning: overStaffQuota
            ? `This gym is over its allowed staff quota (${staffCount}/${maxStaff}).`
            : null,
    };
}

/**
 * GET /api/platform/tenants/:id/staff
 * Every gym user, including the owner.
 */
const listTenantStaff = async (req, res) => {
    try {
        const tenant = await findTenant(req.params.id);
        if (!tenant) return res.status(404).json({ message: "Tenant not found" });

        const ownerId = tenant.ownerUserId ? String(tenant.ownerUserId) : "";
        const {
            findStaffInTenant,
            withMembershipContext,
        } = require("../utils/staffMembership");
        const usersRaw = await findStaffInTenant(tenant._id, {}, {
            select: "name email username mobile_number role allowedLocationIds canAccessAllLocations tenantId memberships",
            sort: { name: 1 },
            lean: true,
        });
        const users = usersRaw
            .map((u) => withMembershipContext(u, tenant._id))
            .filter(Boolean);

        const quota = staffQuotaSnapshot(tenant, users.length);
        res.json({
            users: users.map((user) => serializeStaff(user, ownerId, tenant._id)),
            overStaffQuota: quota.overStaffQuota,
            staffQuotaWarning: quota.staffQuotaWarning,
            staffQuota: { current: quota.current, max: quota.max },
        });
    } catch (error) {
        logger.error("platform", "listTenantStaff failed", { error: error.message });
        res.status(500).json({ message: "Server error", error: error.message });
    }
};

/**
 * GET /api/platform/tenants/:id/staff/:userId/access
 */
const getTenantStaffAccess = async (req, res) => {
    try {
        const tenant = await findTenant(req.params.id);
        if (!tenant) return res.status(404).json({ message: "Tenant not found" });

        const user = await findStaff(tenant._id, req.params.userId);
        if (!user) return res.status(404).json({ message: "User not found" });

        res.json({
            user: serializeStaff(user, tenant.ownerUserId),
            groups: groupFeaturesFor(platformActor(req), user, accessContextFor(tenant)),
        });
    } catch (error) {
        logger.error("platform", "getTenantStaffAccess failed", { error: error.message });
        res.status(500).json({ message: "Server error", error: error.message });
    }
};

/**
 * POST /api/platform/tenants/:id/staff
 * Body: name, email, mobile_number, role; optional username, password, location grants.
 * Without password → invite token (same flow as tenant onboard).
 */
const createTenantStaff = async (req, res) => {
    try {
        const tenant = await findTenant(req.params.id);
        if (!tenant) return res.status(404).json({ message: "Tenant not found" });

        const {
            name,
            email,
            mobile_number,
            role,
            username: rawUsername,
            password,
            canAccessAllLocations,
            allowedLocationIds,
        } = req.body || {};

        const nextName = String(name || "").trim();
        if (!nextName) return res.status(400).json({ message: "name is required" });
        if (nextName.length > 120) return res.status(400).json({ message: "name must not exceed 120 characters" });

        const normalizedEmail = passwordUtils.normalizeEmail(email);
        if (!normalizedEmail) return res.status(400).json({ message: "email is required" });

        const nextMobile = String(mobile_number || "").trim();
        if (!nextMobile) return res.status(400).json({ message: "mobile_number is required" });

        if (!CREATABLE_ROLES.includes(role)) {
            return res.status(400).json({
                message: role === "Owner"
                    ? "Cannot create another Owner from platform. Transfer ownership first."
                    : "Invalid role",
            });
        }

        let useInvite = password === undefined || password === null || password === "";
        let passwordHash;
        if (!useInvite) {
            const strength = passwordUtils.validatePasswordStrength(password);
            if (!strength.valid) {
                return res.status(400).json({ message: strength.message });
            }
            passwordHash = await passwordUtils.hashPassword(password);
        } else {
            const temporaryPassword = crypto.randomBytes(16).toString("hex") + "A1!";
            passwordHash = await passwordUtils.hashPassword(temporaryPassword);
        }

        await identityUniqueness.assertEmailAvailable(normalizedEmail);
        const phoneKey = await identityUniqueness.assertPhoneAvailable(nextMobile);

        const locationDefaults = defaultLocationFieldsForRole(role);
        const explicitLocation =
            canAccessAllLocations !== undefined || allowedLocationIds !== undefined;
        let locationPayload = explicitLocation
            ? {
                canAccessAllLocations: canAccessAllLocations !== undefined
                    ? Boolean(canAccessAllLocations)
                    : false,
                allowedLocationIds: Array.isArray(allowedLocationIds) ? allowedLocationIds : [],
            }
            : { ...locationDefaults };

        const actor = platformActor(req);

        const user = await runWithTenant(
            { tenantId: String(tenant._id), tenantSlug: tenant.slug },
            async () => {
                if (explicitLocation) {
                    const probe = {
                        role,
                        canAccessAllLocations: false,
                        allowedLocationIds: [],
                        markModified() {},
                    };
                    const grant = await applyLocationAccessToUser(
                        actor,
                        probe,
                        locationPayload,
                        { requireBranches: true }
                    );
                    if (grant?.error) {
                        const err = new Error(grant.error);
                        err.status = grant.status || 400;
                        throw err;
                    }
                    locationPayload.canAccessAllLocations = probe.canAccessAllLocations;
                    locationPayload.allowedLocationIds = probe.allowedLocationIds;
                }

                const username = await resolveUsername(User, tenant, {
                    name: nextName,
                    email: normalizedEmail,
                    username: rawUsername,
                });

                const { membershipShape } = require("../utils/staffMembership");
                const locationIds = locationPayload.canAccessAllLocations
                    ? []
                    : (locationPayload.allowedLocationIds || []);
                return User.create({
                    tenantId: tenant._id,
                    name: nextName,
                    email: normalizedEmail,
                    username,
                    password: passwordHash,
                    role,
                    mobile_number: nextMobile,
                    phoneKey,
                    canAccessAllLocations: Boolean(locationPayload.canAccessAllLocations),
                    allowedLocationIds: locationIds,
                    memberships: [
                        membershipShape({
                            tenantId: tenant._id,
                            role,
                            canAccessAllLocations: Boolean(locationPayload.canAccessAllLocations),
                            allowedLocationIds: locationIds,
                        }),
                    ],
                });
            }
        );

        let invite = null;
        let mail = null;
        if (useInvite) {
            const issued = await issueAndSendInvite({
                userId: user._id,
                tenantId: tenant._id,
                email: user.email,
                name: user.name,
                gymName: tenant.name,
                kind: "staff",
            });
            invite = issued.invite;
            mail = issued.mail;
        }

        const staffCount = await User.collection.countDocuments({ tenantId: tenant._id });
        const quota = staffQuotaSnapshot(tenant, staffCount);

        await AuditLog.create({
            tenantId: tenant._id,
            action: "platform_staff_created",
            actor: req.platformUser.id,
            actorRole: "PlatformUser",
            targetType: "user",
            targetId: String(user._id),
            meta: {
                role: user.role,
                invite: Boolean(invite),
                mailSent: Boolean(mail?.sent),
                mailSkipped: Boolean(mail?.skipped),
                mailReason: mail?.reason || null,
                overStaffQuota: quota.overStaffQuota,
                actorEmail: req.platformUser.email,
            },
        });

        res.status(201).json({
            message: invite
                ? (mail?.sent ? "Staff created; invite email sent" : "Staff created; invite issued")
                : "Staff created",
            user: serializeStaff(user, tenant.ownerUserId),
            invite,
            mail,
            overStaffQuota: quota.overStaffQuota,
            staffQuotaWarning: quota.staffQuotaWarning,
            staffQuota: { current: quota.current, max: quota.max },
        });
    } catch (error) {
        if (error.status) return res.status(error.status).json({ message: error.message });
        if (identityUniqueness.replyIfConflict(res, error)) return;
        logger.error("platform", "createTenantStaff failed", { error: error.message });
        res.status(500).json({ message: "Server error", error: error.message });
    }
};

/**
 * POST /api/platform/tenants/:id/staff/:userId/resend-invite
 * Re-issues a password-setup invite and emails the staff member.
 */
const resendTenantStaffInvite = async (req, res) => {
    try {
        const tenant = await findTenant(req.params.id);
        if (!tenant) return res.status(404).json({ message: "Tenant not found" });

        const user = await findStaff(tenant._id, req.params.userId);
        if (!user) return res.status(404).json({ message: "User not found" });
        if (!user.email) {
            return res.status(400).json({ message: "Staff member has no email address" });
        }

        const { invite, mail } = await issueAndSendInvite({
            userId: user._id,
            tenantId: tenant._id,
            email: user.email,
            name: user.name,
            gymName: tenant.name,
            kind: "staff",
        });

        await AuditLog.create({
            tenantId: tenant._id,
            action: "platform_staff_invite_resent",
            actor: req.platformUser.id,
            actorRole: "PlatformUser",
            targetType: "user",
            targetId: String(user._id),
            meta: {
                mailSent: Boolean(mail?.sent),
                mailSkipped: Boolean(mail?.skipped),
                mailReason: mail?.reason || null,
                actorEmail: req.platformUser.email,
            },
        });

        res.json({
            message: mail?.sent
                ? "Invite email sent"
                : mail?.skipped
                    ? "Invite reissued; email was not sent (mail not configured)"
                    : "Invite reissued; email failed to send",
            invite,
            mail,
            user: serializeStaff(user, tenant.ownerUserId),
        });
    } catch (error) {
        logger.error("platform", "resendTenantStaffInvite failed", { error: error.message });
        res.status(500).json({ message: "Server error", error: error.message });
    }
};

/**
 * PATCH /api/platform/tenants/:id/staff/:userId
 * Body: any of name, email, username, mobile_number, role, password,
 * canAccessAllLocations, allowedLocationIds.
 */
const updateTenantStaff = async (req, res) => {
    try {
        const tenant = await findTenant(req.params.id);
        if (!tenant) return res.status(404).json({ message: "Tenant not found" });

        const user = await findStaff(tenant._id, req.params.userId);
        if (!user) return res.status(404).json({ message: "User not found" });

        const {
            name,
            email,
            username: rawUsername,
            mobile_number,
            role,
            password,
            canAccessAllLocations,
            allowedLocationIds,
        } = req.body || {};

        const changes = {};
        const isPrimaryOwner = tenant.ownerUserId && String(user._id) === String(tenant.ownerUserId);

        if (name !== undefined) {
            const nextName = String(name || "").trim();
            if (!nextName) return res.status(400).json({ message: "name is required" });
            if (nextName.length > 120) return res.status(400).json({ message: "name must not exceed 120 characters" });
            if (nextName !== user.name) {
                changes.name = { from: user.name, to: nextName };
                user.name = nextName;
            }
        }

        if (email !== undefined) {
            const normalized = passwordUtils.normalizeEmail(email);
            if (!normalized) return res.status(400).json({ message: "email is required" });
            if (normalized !== user.email) {
                await identityUniqueness.assertEmailAvailable(normalized, { excludeUserId: user._id });
                changes.email = { from: user.email, to: normalized };
                user.email = normalized;
            }
        }

        if (rawUsername !== undefined) {
            const nextUsername = await identityUniqueness.assertUsernameAvailable(rawUsername, {
                excludeUserId: user._id,
            });
            if (nextUsername !== user.username) {
                changes.username = { from: user.username || "", to: nextUsername };
                user.username = nextUsername;
            }
        }

        if (mobile_number !== undefined) {
            const nextMobile = String(mobile_number || "").trim();
            if (!nextMobile) return res.status(400).json({ message: "mobile_number is required" });
            if (nextMobile !== user.mobile_number) {
                const phoneKey = await identityUniqueness.assertPhoneAvailable(nextMobile, {
                    excludeUserId: user._id,
                });
                changes.mobile_number = { from: user.mobile_number || "", to: nextMobile };
                user.mobile_number = nextMobile;
                user.phoneKey = phoneKey;
            }
        }

        if (role !== undefined) {
            if (!GYM_ROLES.includes(role)) {
                return res.status(400).json({ message: "Invalid role" });
            }
            if (isPrimaryOwner && role !== "Owner") {
                return res.status(400).json({
                    message: "Cannot change the primary owner's role. Transfer ownership first.",
                });
            }
            if (role !== user.role) {
                changes.role = { from: user.role, to: role };
                user.role = role;
                user.featureAccess = { grants: [], revokes: [] };
                user.accessOverrides = { add: [], remove: [] };
                if (typeof user.markModified === "function") {
                    user.markModified("featureAccess");
                    user.markModified("accessOverrides");
                }
                syncLegacyFields(user);
            }
        }

        let passwordChanged = false;
        if (password !== undefined && password !== "") {
            const strength = passwordUtils.validatePasswordStrength(password);
            if (!strength.valid) {
                return res.status(400).json({ message: strength.message });
            }
            user.password = await passwordUtils.hashPassword(password);
            passwordUtils.bumpTokenVersion(user);
            passwordChanged = true;
            changes.password = true;
        }

        if (canAccessAllLocations !== undefined || allowedLocationIds !== undefined) {
            if (isPrimaryOwner || user.role === "Owner") {
                user.canAccessAllLocations = true;
                user.allowedLocationIds = [];
                changes.locationAccess = { canAccessAllLocations: true, allowedLocationIds: [] };
            } else {
                const grant = await runWithTenant(
                    { tenantId: String(tenant._id), tenantSlug: tenant.slug },
                    () => applyLocationAccessToUser(
                        platformActor(req),
                        user,
                        {
                            canAccessAllLocations,
                            allowedLocationIds,
                        },
                        { requireBranches: true }
                    )
                );
                if (grant?.error) {
                    return res.status(grant.status || 400).json({ message: grant.error });
                }
                if (grant) {
                    changes.locationAccess = {
                        canAccessAllLocations: grant.canAccessAllLocations,
                        allowedLocationIds: grant.allowedLocationIds,
                    };
                }
            }
        }

        if (Object.keys(changes).length === 0) {
            return res.json({
                message: "No changes",
                user: serializeStaff(user, tenant.ownerUserId),
            });
        }

        await user.save();

        if (passwordChanged) {
            invalidateAuthContext({ userId: user._id, tenantId: tenant._id });
            await passwordSetup.revokeUnusedTokens(user._id);
        } else if (changes.locationAccess || changes.role) {
            invalidateAuthContext({ userId: user._id, tenantId: tenant._id });
        }

        await AuditLog.create({
            tenantId: tenant._id,
            action: "platform_staff_updated",
            actor: req.platformUser.id,
            actorRole: "PlatformUser",
            targetType: "user",
            targetId: String(user._id),
            meta: {
                changes,
                actorEmail: req.platformUser.email,
            },
        });

        res.json({
            message: "Staff updated",
            user: serializeStaff(user, tenant.ownerUserId),
        });
    } catch (error) {
        if (identityUniqueness.replyIfConflict(res, error)) return;
        logger.error("platform", "updateTenantStaff failed", { error: error.message });
        res.status(500).json({ message: "Server error", error: error.message });
    }
};

/**
 * DELETE /api/platform/tenants/:id/staff/:userId
 */
const deleteTenantStaff = async (req, res) => {
    try {
        const tenant = await findTenant(req.params.id);
        if (!tenant) return res.status(404).json({ message: "Tenant not found" });

        const user = await findStaff(tenant._id, req.params.userId);
        if (!user) return res.status(404).json({ message: "User not found" });

        const isPrimaryOwner = tenant.ownerUserId && String(user._id) === String(tenant.ownerUserId);
        if (isPrimaryOwner) {
            return res.status(400).json({
                message: "Cannot delete the primary owner. Transfer ownership first.",
            });
        }

        const snapshot = {
            _id: user._id,
            name: user.name,
            email: user.email,
            role: user.role,
        };

        await User.deleteOne({ _id: user._id, tenantId: tenant._id });
        invalidateAuthContext({ userId: user._id, tenantId: tenant._id });
        await passwordSetup.revokeUnusedTokens(user._id);

        await AuditLog.create({
            tenantId: tenant._id,
            action: "platform_staff_deleted",
            actor: req.platformUser.id,
            actorRole: "PlatformUser",
            targetType: "user",
            targetId: String(snapshot._id),
            meta: {
                name: snapshot.name,
                email: snapshot.email,
                role: snapshot.role,
                actorEmail: req.platformUser.email,
            },
        });

        const staffCount = await User.collection.countDocuments({ tenantId: tenant._id });
        const quota = staffQuotaSnapshot(tenant, staffCount);

        res.json({
            message: "Staff deleted",
            overStaffQuota: quota.overStaffQuota,
            staffQuotaWarning: quota.staffQuotaWarning,
            staffQuota: { current: quota.current, max: quota.max },
        });
    } catch (error) {
        logger.error("platform", "deleteTenantStaff failed", { error: error.message });
        res.status(500).json({ message: "Server error", error: error.message });
    }
};

/**
 * PUT /api/platform/tenants/:id/staff/:userId/access
 * Body: { features: string[] } enabled feature keys.
 */
const updateTenantStaffAccess = async (req, res) => {
    try {
        const { features } = req.body || {};
        if (!Array.isArray(features) || features.some((key) => typeof key !== "string")) {
            return res.status(400).json({ message: "features must be an array of feature keys" });
        }

        const tenant = await findTenant(req.params.id);
        if (!tenant) return res.status(404).json({ message: "Tenant not found" });

        const user = await findStaff(tenant._id, req.params.userId);
        if (!user) return res.status(404).json({ message: "User not found" });

        const actor = platformActor(req);
        const context = accessContextFor(tenant);
        const diff = diffConfirmedFeatures(actor, user, features, context);
        if (diff.error) return res.status(400).json({ message: diff.error });

        user.featureAccess = { grants: diff.grants, revokes: diff.revokes };
        if (typeof user.markModified === "function") user.markModified("featureAccess");
        syncLegacyFields(user);
        await user.save();

        await AuditLog.create({
            tenantId: tenant._id,
            action: "platform_staff_access_updated",
            actor: req.platformUser.id,
            actorRole: "PlatformUser",
            targetType: "user",
            targetId: String(user._id),
            meta: {
                grants: diff.grants,
                revokes: diff.revokes,
                role: user.role,
                actorEmail: req.platformUser.email,
            },
        });

        res.json({
            message: "Access updated",
            user: serializeStaff(user, tenant.ownerUserId),
            groups: groupFeaturesFor(actor, user, context),
        });
    } catch (error) {
        logger.error("platform", "updateTenantStaffAccess failed", { error: error.message });
        res.status(500).json({ message: "Server error", error: error.message });
    }
};

module.exports = {
    listTenantStaff,
    getTenantStaffAccess,
    createTenantStaff,
    resendTenantStaffInvite,
    updateTenantStaff,
    updateTenantStaffAccess,
    deleteTenantStaff,
};
