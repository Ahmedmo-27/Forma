/**
 * Normalize / compare package promotion gift lines.
 */

const { PROMOTION_TYPES, REF_REQUIRED_TYPES } = require("../models/packagePromotionSchema");

const ENTITLEMENT_TYPES = new Set(["freeze_days", "invitations", "pt_sessions", "session_credits"]);

function refIdToString(refId) {
    if (refId == null || refId === "") return null;
    if (typeof refId === "object" && refId._id) return String(refId._id);
    return String(refId);
}

/**
 * Normalize a promotions array for storage / snapshot / comparison.
 */
function normalizePromotions(list) {
    if (!Array.isArray(list)) return [];
    return list
        .map((raw) => {
            if (!raw || typeof raw !== "object") return null;
            const type = String(raw.type || "").trim();
            if (!PROMOTION_TYPES.includes(type)) return null;
            const quantity = Math.max(1, Math.floor(Number(raw.quantity) || 1));
            const needsRef = REF_REQUIRED_TYPES.has(type);
            const refId = needsRef ? refIdToString(raw.refId) : null;
            if (needsRef && !refId) return null;
            const name = String(raw.name || "").trim().slice(0, 160);
            return {
                type,
                refId: needsRef ? refId : null,
                quantity,
                name,
            };
        })
        .filter(Boolean);
}

function promotionKey(line) {
    return `${line.type}|${line.refId || ""}|${line.quantity}`;
}

/**
 * Order-insensitive equality of two promotion lists.
 */
function promotionsDiffer(baseList, proposedList) {
    const a = normalizePromotions(baseList).map(promotionKey).sort();
    const b = normalizePromotions(proposedList).map(promotionKey).sort();
    if (a.length !== b.length) return true;
    return a.some((key, i) => key !== b[i]);
}

/**
 * Snapshot-ready promotions (ObjectIds left as strings; mongoose casts on save).
 */
function snapshotPromotions(list) {
    return normalizePromotions(list).map((line) => ({
        type: line.type,
        refId: line.refId,
        quantity: line.quantity,
        name: line.name,
    }));
}

module.exports = {
    PROMOTION_TYPES,
    REF_REQUIRED_TYPES,
    ENTITLEMENT_TYPES,
    normalizePromotions,
    promotionsDiffer,
    snapshotPromotions,
    promotionKey,
};
