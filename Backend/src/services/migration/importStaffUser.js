const crypto = require("crypto");
const User = require("../../models/User");
const Tenant = require("../../models/Tenant");
const { hashPassword, normalizeEmail } = require("../../utils/passwordUtils");
const { resolveUsername } = require("../../utils/username");
const { membershipShape } = require("../../utils/staffMembership");
const { defaultLocationFieldsForRole } = require("../../utils/userLocationAccess");
const { issueAndSendInvite } = require("../staffInviteService");
const { remainingCapacity } = require("../planLimitService");
const { getTenantId, runAsPlatform } = require("../../context/tenantContext");
const { normalizeMigrationPhone } = require("./phoneNormalize");

const STAFF_ROLES = [
    "Owner", "General Manager", "Receptionist", "Coach", "Head Coach",
    "Accountant", "Sales", "Sales Manager", "Retail",
];

/**
 * Create a staff user via invite (same path as empty-password createStaffUser).
 * Returns { user, invited, warning } or { skipped, reason }.
 */
async function importStaffUser({
    name,
    email,
    phone,
    role: rawRole,
    locationIds = [],
    createdBy,
    /** Optional: returns the _id to create the user with (import undo ledger). */
    reserveId = null,
}) {
    const normalizedEmail = normalizeEmail(email);
    if (!normalizedEmail) {
        return { skipped: true, reason: "Missing email" };
    }

    const existing = await runAsPlatform(
        () => User.findOne({ email: normalizedEmail }).select("_id").lean(),
        { reason: "migration staff email uniqueness check" }
    );
    if (existing) {
        return { skipped: true, reason: "Email already exists", existingId: String(existing._id) };
    }

    const tenantId = getTenantId();
    const capacity = await remainingCapacity(tenantId, "maxStaff");
    if (capacity && capacity.remaining <= 0) {
        return { skipped: true, reason: `Plan limit of ${capacity.max} staff accounts reached.` };
    }

    const role = STAFF_ROLES.includes(rawRole) ? rawRole : "Sales";
    const displayName = String(name || normalizedEmail).trim();
    const mobile = String(phone || "").trim() || "0000000000";
    const warning = !String(phone || "").trim()
        ? "Staff created without phone; placeholder mobile used"
        : null;

    const phoneKey = normalizeMigrationPhone(mobile).phoneKey || "";
    const tempPassword = crypto.randomBytes(16).toString("hex") + "A1!";
    const hashedPassword = await hashPassword(tempPassword);

    const staffTenant = await runAsPlatform(
        () => Tenant.findById(tenantId).select("slug name"),
        { reason: "migration staff invite tenant" }
    );

    const username = await resolveUsername(User, staffTenant, {
        name: displayName,
        email: normalizedEmail,
    });

    const locationDefaults = defaultLocationFieldsForRole(role);
    const hasExplicitLocs = Array.isArray(locationIds) && locationIds.filter(Boolean).length > 0;
    const canAll = Boolean(locationDefaults.canAccessAllLocations);
    const resolvedLocIds = canAll
        ? []
        : (hasExplicitLocs ? locationIds.filter(Boolean) : (locationDefaults.allowedLocationIds || []));
    const homeMembership = membershipShape({
        tenantId,
        role,
        canAccessAllLocations: canAll,
        allowedLocationIds: resolvedLocIds,
    });

    const user = await User.create({
        ...(reserveId ? { _id: await reserveId() } : {}),
        name: displayName,
        email: normalizedEmail,
        username,
        password: hashedPassword,
        role,
        mobile_number: mobile,
        phoneKey,
        canAccessAllLocations: canAll,
        allowedLocationIds: resolvedLocIds,
        memberships: [homeMembership],
    });

    await issueAndSendInvite({
        userId: user._id,
        tenantId,
        email: user.email,
        name: user.name,
        gymName: staffTenant?.name || "your gym",
        kind: "staff",
    });

    return {
        user,
        invited: true,
        warning,
        createdBy,
    };
}

module.exports = {
    importStaffUser,
    STAFF_ROLES,
};
