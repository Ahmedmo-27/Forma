const User = require("../../models/User");
const { usernameFromName } = require("../../utils/username");

function escapeRegex(value) {
    return String(value || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function matchStaffCandidate(raw, candidates) {
    const wantUser = usernameFromName(raw);
    const wantLower = String(raw || "").trim().toLowerCase().replace(/\s+/g, " ");
    const wantCompact = wantLower.replace(/\s+/g, "");

    for (const u of candidates) {
        const uname = String(u.username || "").toLowerCase();
        const unameTail = uname.includes(".") ? uname.split(".").slice(1).join(".") : uname;
        const nameLower = String(u.name || "").toLowerCase().replace(/\s+/g, " ").trim();
        const emailLower = String(u.email || "").toLowerCase().trim();
        const emailLocal = emailLower.split("@")[0];

        if (
            nameLower === wantLower
            || (emailLower && emailLower === wantLower)
            || (wantUser && (unameTail === wantUser || uname.endsWith(`.${wantUser}`)))
            || (emailLocal && emailLocal === wantCompact)
            || (wantUser && nameLower.replace(/\s+/g, ".") === wantUser)
        ) {
            return u;
        }
    }
    return null;
}

/**
 * Resolve a sheet staff label (name, username, or email) to a matching User _id
 * for the given roles, or to a pendingStaff entry during draft validation.
 */
async function resolveStaffUserByLabel(label, roles, { cache, pendingStaff } = {}) {
    const raw = String(label || "").trim();
    if (!raw) return null;

    const key = `${roles.join(",")}:${raw.toLowerCase().replace(/\s+/g, " ")}`;
    if (cache?.has(key)) return cache.get(key);

    let resolved = null;

    const exact = await User.findOne({
        role: { $in: roles },
        name: new RegExp(`^${escapeRegex(raw)}$`, "i"),
    }).select("_id name username email role").lean();

    if (exact) {
        resolved = String(exact._id);
    } else {
        const staff = await User.find({ role: { $in: roles } })
            .select("_id name username email role")
            .lean();
        const hit = matchStaffCandidate(raw, staff);
        if (hit) {
            resolved = String(hit._id);
        } else if (Array.isArray(pendingStaff) && pendingStaff.length) {
            const roleSet = new Set(roles.map((r) => r.toLowerCase()));
            const scoped = pendingStaff.filter((p) => !p.role || roleSet.has(String(p.role).toLowerCase()));
            const pendingHit = matchStaffCandidate(raw, scoped);
            if (pendingHit) {
                resolved = `pending:${pendingHit.email || pendingHit.name}`;
            }
        }
    }

    if (cache) cache.set(key, resolved);
    return resolved;
}

module.exports = {
    resolveStaffUserByLabel,
    matchStaffCandidate,
};
