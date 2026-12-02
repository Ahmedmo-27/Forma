const { isPlatformContext, runAsPlatform } = require("../context/tenantContext");
const { normalizeEmail } = require("./passwordUtils");
const { toWhatsAppDigits } = require("../services/whatsapp/phone");

const FIELD_LABELS = {
    email: "email",
    username: "username",
    phone: "phone number",
    phoneKey: "phone number",
    mobile_number: "phone number",
    phones: "phone number",
};

function normalizePhone(value) {
    const raw = String(value ?? "").trim();
    if (!raw || raw === "hidden") return "";
    return toWhatsAppDigits(raw) || raw.replace(/\D/g, "");
}

/** Stored and canonical forms that should count as the same phone. */
function phoneCandidates(value) {
    const values = new Set();
    const trimmed = String(value ?? "").trim();
    if (trimmed && trimmed !== "hidden") values.add(trimmed);

    const digits = trimmed.replace(/\D/g, "");
    if (digits) {
        values.add(digits);
        if (digits.startsWith("00")) values.add(digits.slice(2));
    }

    const canonical = normalizePhone(value);
    if (canonical) {
        values.add(canonical);
        if (canonical.startsWith("20") && canonical.length > 2) {
            const local = canonical.slice(2);
            values.add(local);
            values.add(`0${local}`);
            values.add(`+${canonical}`);
            values.add(`00${canonical}`);
        }
    }

    return [...values].filter(Boolean);
}

function duplicateError(field) {
    const label = FIELD_LABELS[field] || "value";
    const error = new Error(`This ${label} is already in use.`);
    error.statusCode = 409;
    error.code = "CONFLICT_DUPLICATE";
    error.field = field === "phoneKey" || field === "mobile_number" || field === "phones" ? "phone" : field;
    return error;
}

async function unscoped(fn) {
    if (isPlatformContext()) return fn();
    return runAsPlatform(fn, { reason: "global identity uniqueness check" });
}

function models() {
    return {
        User: require("../models/User"),
        Member: require("../models/Member"),
        PlatformUser: require("../models/PlatformUser"),
    };
}

function sameTenantId(a, b) {
    if (a == null || b == null) return false;
    return String(a) === String(b);
}

async function assertUsernameAvailable(username, { excludeUserId } = {}) {
    const { normalizeUsername, validateUsernameFormat } = require("./username");
    const parsed = validateUsernameFormat(username);
    if (!parsed.ok) {
        const error = new Error(parsed.message);
        error.statusCode = 400;
        error.code = "INVALID_USERNAME";
        throw error;
    }

    const normalized = normalizeUsername(parsed.username);
    const { User } = models();
    const taken = await unscoped(async () => {
        const query = { username: normalized };
        if (excludeUserId) query._id = { $ne: excludeUserId };
        return Boolean(await User.findOne(query).select("_id"));
    });

    if (taken) throw duplicateError("username");
    return normalized;
}

async function assertEmailAvailable(email, { excludeUserId, excludePlatformUserId } = {}) {
    const normalized = normalizeEmail(email);
    if (!normalized) return normalized;

    const { User, PlatformUser } = models();
    const taken = await unscoped(async () => {
        const userQuery = { email: normalized };
        if (excludeUserId) userQuery._id = { $ne: excludeUserId };
        const user = await User.findOne(userQuery);
        if (user) return true;

        const platformQuery = { email: normalized };
        if (excludePlatformUserId) platformQuery._id = { $ne: excludePlatformUserId };
        const platformUser = await PlatformUser.findOne(platformQuery);
        return Boolean(platformUser);
    });

    if (taken) throw duplicateError("email");
    return normalized;
}

/**
 * Look up who holds a phone.
 * Staff (User) phones are always checked globally (reported as kind "user").
 * Member phones: when `for: "member"` and `tenantId` are set, only that tenant's members count.
 * When `for: "user"` (staff identity), members are not looked up — staff and members may share
 * a phone across tenants (and even within one gym).
 * Returns { kind: null| "user"|"member", phoneKey, doc?, tenantId? }.
 * Callers using for: "member" should ignore kind "user" — staff may also be members elsewhere.
 */
async function findPhoneConflict(phone, {
    excludeUserId,
    excludeMemberId,
    tenantId = null,
    for: purpose = "user",
} = {}) {
    const phoneKey = normalizePhone(phone);
    if (!phoneKey) {
        const error = new Error("A valid phone number is required");
        error.statusCode = 400;
        error.code = "INVALID_PHONE";
        throw error;
    }

    const candidates = phoneCandidates(phone);
    const { User, Member } = models();
    return unscoped(async () => {
        // Staff identity: only other Users conflict. Members may coexist with staff.
        if (purpose !== "member") {
            const userQuery = {
                $or: [
                    { phoneKey: { $in: candidates } },
                    { mobile_number: { $in: candidates } },
                ],
            };
            if (excludeUserId) userQuery._id = { $ne: excludeUserId };
            const user = await User.findOne(userQuery)
                .select("_id tenantId phoneKey mobile_number name email memberships");
            if (user) {
                return { kind: "user", phoneKey, doc: user, tenantId: user.tenantId || null };
            }
            return { kind: null, phoneKey, doc: null, tenantId: null };
        }

        // Member flows only care about same-tenant members; staff User phones may coexist.
        const memberQuery = {
            $or: [
                { phoneKey: { $in: candidates } },
                { phones: { $in: candidates } },
            ],
        };
        if (excludeMemberId) memberQuery._id = { $ne: excludeMemberId };
        // Member phones are unique per gym; cross-tenant member dupes are allowed.
        if (tenantId) {
            memberQuery.tenantId = tenantId;
        }
        const member = await Member.findOne(memberQuery)
            .select("_id tenantId systemId name locationId locationIds phones phoneKey");
        if (member) {
            return { kind: "member", phoneKey, doc: member, tenantId: member.tenantId || null };
        }

        return { kind: null, phoneKey, doc: null, tenantId: null };
    });
}

/**
 * @param {string} phone
 * @param {{ excludeUserId?, excludeMemberId?, tenantId?, for?: "user"|"member" }} [options]
 *   - for: "user" (default) — any staff User anywhere conflicts; Member phones do not
 *   - for: "member" — Member only conflicts in the same tenantId; staff User phones do not conflict
 */
async function assertPhoneAvailable(phone, {
    excludeUserId,
    excludeMemberId,
    tenantId = null,
    for: purpose = "user",
} = {}) {
    const conflict = await findPhoneConflict(phone, {
        excludeUserId,
        excludeMemberId,
        tenantId,
        for: purpose,
    });

    if (purpose === "member") {
        // Staff elsewhere may also be a member here — User phones are not conflicts.
        if (conflict.kind === "member" && sameTenantId(conflict.tenantId, tenantId)) {
            throw duplicateError("phone");
        }
        return conflict.phoneKey;
    }

    // Staff identity: only other staff Users block.
    if (conflict.kind === "user") throw duplicateError("phone");
    return conflict.phoneKey;
}

/**
 * Build a set of phone candidate strings already taken.
 * When tenantId is set (member import), only that tenant's members are included —
 * staff User phones are omitted so staff-elsewhere can import as members.
 * Without tenantId, includes all staff phones plus all members.
 */
async function takenPhoneSet(phones, { tenantId = null } = {}) {
    const candidates = [...new Set(phones.flatMap((phone) => phoneCandidates(phone)))];
    if (!candidates.length) return new Set();

    const { User, Member } = models();
    return unscoped(async () => {
        const memberFilter = {
            $or: [
                { phoneKey: { $in: candidates } },
                { phones: { $in: candidates } },
            ],
        };
        if (tenantId) memberFilter.tenantId = tenantId;

        const memberPromise = Member.find(memberFilter).select("phones phoneKey").lean();
        const userPromise = tenantId
            ? Promise.resolve([])
            : User.find({
                $or: [
                    { phoneKey: { $in: candidates } },
                    { mobile_number: { $in: candidates } },
                ],
            }).select("mobile_number phoneKey").lean();

        const [members, users] = await Promise.all([memberPromise, userPromise]);

        const taken = new Set();
        for (const member of members) {
            for (const value of phoneCandidates(member.phoneKey || member.phones)) taken.add(value);
        }
        for (const user of users) {
            for (const value of phoneCandidates(user.phoneKey || user.mobile_number)) taken.add(value);
        }
        return taken;
    });
}

function phoneAlreadyUsed(taken, phone) {
    return phoneCandidates(phone).some((value) => taken.has(value));
}

function replyIfConflict(res, error) {
    if (error?.statusCode === 409) {
        res.status(409).json({
            code: error.code || "CONFLICT_DUPLICATE",
            message: error.message,
            field: error.field,
        });
        return true;
    }

    if (error?.code === 11000) {
        const raw = Object.keys(error.keyPattern || {}).find((key) => key !== "tenantId") || "record";
        const field = FIELD_LABELS[raw] ? (raw === "email" || raw === "username" ? raw : "phone") : "record";
        const label = FIELD_LABELS[raw] || "value";
        res.status(409).json({
            code: "CONFLICT_DUPLICATE",
            message: `This ${label} is already in use.`,
            field,
        });
        return true;
    }

    if (error?.statusCode === 400 && (error.code === "INVALID_PHONE" || error.code === "INVALID_USERNAME")) {
        res.status(400).json({ message: error.message, code: error.code, field: error.field || (error.code === "INVALID_USERNAME" ? "username" : undefined) });
        return true;
    }

    return false;
}

module.exports = {
    normalizePhone,
    phoneCandidates,
    assertEmailAvailable,
    assertUsernameAvailable,
    findPhoneConflict,
    assertPhoneAvailable,
    takenPhoneSet,
    phoneAlreadyUsed,
    replyIfConflict,
    sameTenantId,
};
