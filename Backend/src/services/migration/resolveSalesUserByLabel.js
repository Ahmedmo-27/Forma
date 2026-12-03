const User = require("../../models/User");
const { usernameFromName } = require("../../utils/username");

const SALES_ROLES = ["Sales", "Sales Manager"];

function escapeRegex(value) {
    return String(value || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Resolve a sheet salesman label to a Sales / Sales Manager user id.
 * Returns null when no confident match.
 */
async function resolveSalesUserByLabel(label, { cache } = {}) {
    const raw = String(label || "").trim();
    if (!raw) return null;

    const key = raw.toLowerCase().replace(/\s+/g, " ");
    if (cache?.has(key)) return cache.get(key);

    let resolved = null;

    const exact = await User.findOne({
        role: { $in: SALES_ROLES },
        name: new RegExp(`^${escapeRegex(raw)}$`, "i"),
    }).select("_id name username email role").lean();

    if (exact) {
        resolved = String(exact._id);
    } else {
        const staff = await User.find({ role: { $in: SALES_ROLES } })
            .select("_id name username email")
            .lean();
        const wantUser = usernameFromName(raw);
        const wantLower = key;

        for (const u of staff) {
            const uname = String(u.username || "").toLowerCase();
            const unameTail = uname.includes(".") ? uname.split(".").slice(1).join(".") : uname;
            const nameLower = String(u.name || "").toLowerCase().replace(/\s+/g, " ");
            const emailLocal = String(u.email || "").split("@")[0].toLowerCase();
            if (
                (wantUser && (unameTail === wantUser || uname.endsWith(`.${wantUser}`)))
                || nameLower === wantLower
                || emailLocal === wantLower.replace(/\s+/g, "")
                || (wantUser && nameLower.replace(/\s+/g, ".") === wantUser)
            ) {
                resolved = String(u._id);
                break;
            }
        }
    }

    if (cache) cache.set(key, resolved);
    return resolved;
}

module.exports = {
    resolveSalesUserByLabel,
    SALES_ROLES,
};
