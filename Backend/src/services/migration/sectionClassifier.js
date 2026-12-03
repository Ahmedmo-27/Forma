const { classifyColumns } = require("./columnClassifier");
const {
    ENTITY_TYPES,
    ENTITY_ROLE_WEIGHTS,
    SHEET_NAME_CUES,
    ENTITY_THRESHOLD,
    confidenceFromEntityScore,
} = require("./entityRegistry");
const { isOfferLike } = require("./columnClassifier");

function sheetNameBoost(sheetName, entityType) {
    const cues = SHEET_NAME_CUES[entityType] || [];
    const name = String(sheetName || "");
    for (const re of cues) {
        if (re.test(name)) return 0.35;
    }
    return 0;
}

function roleFingerprintScore(columnMap, columns, entityType) {
    const weights = ENTITY_ROLE_WEIGHTS[entityType];
    if (!weights) return 0;
    let score = 0;
    let max = 0;
    const present = new Set([
        ...Object.keys(columnMap || {}),
        ...(columns || [])
            .filter((c) => c.role !== "ignore")
            .map((c) => c.role),
    ]);
    for (const [role, weight] of Object.entries(weights)) {
        max += weight;
        if (present.has(role)) score += weight;
    }
    return max ? score / max : 0;
}

function offerDensityBoost(dataRows, columnMap) {
    const offerIdx = columnMap?.offer;
    if (offerIdx == null) return 0;
    let hits = 0;
    let n = 0;
    for (const row of dataRows || []) {
        const v = row?.[offerIdx];
        if (v == null || v === "") continue;
        n += 1;
        if (isOfferLike(v)) hits += 1;
    }
    if (!n) return 0;
    return (hits / n) * 0.25;
}

function dropinBoost(dataRows, columnMap) {
    const offerIdx = columnMap?.offer;
    if (offerIdx == null) return 0;
    let hits = 0;
    let n = 0;
    for (const row of dataRows || []) {
        const v = row?.[offerIdx];
        if (v == null || v === "") continue;
        n += 1;
        if (/\bdrop[\s-]?in\b/i.test(String(v))) hits += 1;
    }
    if (!n) return 0;
    const ratio = hits / n;
    return ratio > 0.5 ? 0.3 : ratio * 0.15;
}

/**
 * Classify a prepared section (headers + dataRows) into an entityType.
 */
function classifySectionEntity({
    sheetName,
    headers,
    dataRows,
    columnCount,
    knownBranches = [],
}) {
    const classified = classifyColumns({
        dataRows,
        headers,
        columnCount,
        knownBranches,
    });

    // Bring medium-confidence core roles into fingerprint map
    const effectiveMap = { ...classified.columnMap };
    for (const col of classified.columns) {
        if (col.role === "ignore") continue;
        if (effectiveMap[col.role] != null) continue;
        if (col.confidence === "medium") effectiveMap[col.role] = col.index;
    }

    const scores = {};
    for (const entityType of ENTITY_TYPES) {
        if (entityType === "unknown") continue;
        let score = roleFingerprintScore(effectiveMap, classified.columns, entityType);
        score += sheetNameBoost(sheetName, entityType);
        if (entityType === "sales_ledger") {
            score += offerDensityBoost(dataRows, effectiveMap);
            // headerless free-text sales logs: phone+name+amount+offer/branch
            if (effectiveMap.phone != null && effectiveMap.name != null && (effectiveMap.offer != null || effectiveMap.amount != null)) {
                score += 0.2;
            }
        }
        if (entityType === "dropins") {
            score += dropinBoost(dataRows, effectiveMap);
        }
        if (entityType === "members" && effectiveMap.offer != null) {
            // Prefer sales_ledger when offer column exists
            score -= 0.15;
        }
        scores[entityType] = score;
    }

    const ranked = Object.entries(scores).sort((a, b) => b[1] - a[1]);
    const [bestType, bestScore] = ranked[0] || ["unknown", 0];
    const second = ranked[1]?.[1] || 0;

    let entityType = bestType;
    let entityConfidence = confidenceFromEntityScore(bestScore);
    if (bestScore < ENTITY_THRESHOLD) {
        entityType = "unknown";
        entityConfidence = "low";
    } else if (bestScore - second < 0.08 && bestScore < 0.7) {
        entityConfidence = entityConfidence === "high" ? "medium" : entityConfidence;
    }

    return {
        entityType,
        entityConfidence,
        entityScore: bestScore,
        entityScores: scores,
        columns: classified.columns,
        columnMap: effectiveMap,
        lowConfidenceColumns: classified.lowConfidenceColumns,
    };
}

module.exports = {
    classifySectionEntity,
    roleFingerprintScore,
    sheetNameBoost,
};
