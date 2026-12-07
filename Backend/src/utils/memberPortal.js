const crypto = require("crypto");
const jwt = require("jsonwebtoken");

/** Member portal sessions are long so members are not signed out on their phone every day. */
const MEMBER_SESSION_TTL = "30d";
const TOKEN_KIND = "member";

// No 0/o, 1/l/i so a password read off a phone screen is typed right the first time.
const PASSWORD_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";
const GENERATED_PASSWORD_LENGTH = 10;

const MEMBER_PASSWORD_MIN = 8;
const MEMBER_PASSWORD_MAX = 200;

/** "<gym slug>.<memberId>", e.g. "leap.1024". */
function portalUsername(tenantSlug, memberId) {
    if (!tenantSlug || memberId == null || String(memberId).trim() === "") return null;
    return `${String(tenantSlug).trim().toLowerCase()}.${String(memberId).trim()}`;
}

/**
 * Guest username, "<gym slug>.g<systemId>", e.g. "leap.g512".
 * The "g" keeps it apart from member usernames: systemId and memberId are
 * separate number sequences, so "leap.512" may be a different person.
 */
function guestPortalUsername(tenantSlug, systemId) {
    if (!tenantSlug || systemId == null || String(systemId).trim() === "") return null;
    return `${String(tenantSlug).trim().toLowerCase()}.g${String(systemId).trim()}`;
}

/** A subscribed member with a member ID. Everyone else in the system is a guest. */
function isFullMember(member) {
    const isGuest = member?.status === "guest" || member?.isMember === false;
    const hasMemberId = member?.memberId != null && String(member.memberId).trim() !== "";
    return !isGuest && hasMemberId;
}

/** The username a person signs in with now: member style once they have a member ID. */
function portalUsernameFor(tenantSlug, member) {
    if (isFullMember(member)) return portalUsername(tenantSlug, member.memberId);
    return guestPortalUsername(tenantSlug, member?.systemId);
}

/**
 * Split a portal username into gym slug and number.
 *   "<slug>.<digits>"  → { kind: "member", memberId }
 *   "<slug>.g<digits>" → { kind: "guest",  systemId }
 * Splits on the last period so a slug that contains one still works.
 * Returns null for anything else.
 */
function parsePortalUsername(value) {
    const raw = String(value || "").trim().toLowerCase();
    if (!raw || raw.length > 120) return null;
    const dot = raw.lastIndexOf(".");
    if (dot <= 0 || dot === raw.length - 1) return null;
    const slug = raw.slice(0, dot);
    const idPart = raw.slice(dot + 1);
    if (!/^[a-z0-9][a-z0-9._-]*$/.test(slug)) return null;
    const match = /^(g?)(\d{1,12})$/.exec(idPart);
    if (!match) return null;
    const number = Number(match[2]);
    if (!Number.isSafeInteger(number)) return null;
    if (match[1] === "g") {
        return { slug, kind: "guest", systemId: number, username: `${slug}.g${number}` };
    }
    return { slug, kind: "member", memberId: number, username: `${slug}.${number}` };
}

function generatePortalPassword(length = GENERATED_PASSWORD_LENGTH) {
    let out = "";
    for (let i = 0; i < length; i += 1) {
        out += PASSWORD_ALPHABET[crypto.randomInt(PASSWORD_ALPHABET.length)];
    }
    return out;
}

/** Rules for a password the member picks: long enough, with a letter and a number. */
function validateMemberPassword(password) {
    if (typeof password !== "string" || password.length < MEMBER_PASSWORD_MIN) {
        return { valid: false, message: `Password must be at least ${MEMBER_PASSWORD_MIN} characters` };
    }
    if (password.length > MEMBER_PASSWORD_MAX) {
        return { valid: false, message: `Password must not exceed ${MEMBER_PASSWORD_MAX} characters` };
    }
    if (!/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) {
        return { valid: false, message: "Password must include at least one letter and one number" };
    }
    return { valid: true };
}

function signMemberToken(account, member, tenant) {
    return jwt.sign(
        {
            kind: TOKEN_KIND,
            id: String(member._id),
            tenantId: String(tenant._id),
            tenantSlug: tenant.slug || null,
            version: Number(account.tokenVersion) || 0,
        },
        process.env.JWT_SECRET,
        { expiresIn: MEMBER_SESSION_TTL }
    );
}

/** Verifies a token and makes sure it is a member token, never a staff or platform one. */
function verifyMemberToken(token) {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    if (decoded?.kind !== TOKEN_KIND || !decoded.id || !decoded.tenantId) {
        const error = new Error("Not a member session token");
        error.statusCode = 401;
        throw error;
    }
    return decoded;
}

function isMemberToken(decoded) {
    return decoded?.kind === TOKEN_KIND;
}

/** WhatsApp text with the login details. Outbound to the member, so it stays in English. */
function portalAccessMessage({ memberName, gymName, username, password, loginUrl, guest = false }) {
    const name = memberName || "there";
    const brand = gymName || "your gym";
    const lines = [
        `Hello ${name}, your ${brand} ${guest ? "guest" : "member"} account is ready.`,
        "",
        `Username: ${username}`,
        `Password: ${password}`,
    ];
    if (loginUrl) lines.push("", `Sign in here: ${loginUrl}`);
    lines.push("", "Please change your password after you sign in. Do not share it with anyone.");
    return lines.join("\n");
}

module.exports = {
    MEMBER_SESSION_TTL,
    GENERATED_PASSWORD_LENGTH,
    portalUsername,
    guestPortalUsername,
    portalUsernameFor,
    isFullMember,
    parsePortalUsername,
    generatePortalPassword,
    validateMemberPassword,
    signMemberToken,
    verifyMemberToken,
    isMemberToken,
    portalAccessMessage,
};
