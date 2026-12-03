/**
 * Soft name match for phone-collision guards during migration.
 * Token overlap ≥ 0.6 or one normalized string contains the other.
 */
function normalizeNameTokens(value) {
    return String(value || "")
        .normalize("NFKC")
        .toLowerCase()
        .replace(/['’`]/g, "")
        .replace(/[^\p{L}\p{M}\p{N}\s]/gu, " ")
        .split(/\s+/)
        .filter(Boolean);
}

function namesSoftMatch(a, b) {
    const left = String(a || "").trim();
    const right = String(b || "").trim();
    if (!left || !right) return true; // missing name → don't block on mismatch

    const na = left.normalize("NFKC").toLowerCase().replace(/\s+/g, " ");
    const nb = right.normalize("NFKC").toLowerCase().replace(/\s+/g, " ");
    if (na === nb) return true;
    if (na.includes(nb) || nb.includes(na)) return true;

    const ta = normalizeNameTokens(left);
    const tb = normalizeNameTokens(right);
    if (!ta.length || !tb.length) return true;

    const setB = new Set(tb);
    const overlap = ta.filter((t) => setB.has(t)).length;
    const denom = Math.max(ta.length, tb.length);
    return denom > 0 && (overlap / denom) >= 0.6;
}

module.exports = {
    namesSoftMatch,
    normalizeNameTokens,
};
