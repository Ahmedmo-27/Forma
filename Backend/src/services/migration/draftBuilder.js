const { classifyColumns, parseAmountValue } = require("./columnClassifier");
const { parseOfferText, packageKeyFromParsed, suggestPackageName } = require("./offerParser");
const { splitSharedNames } = require("./nameSplitter");
const { normalizeMigrationPhone } = require("./phoneNormalize");
const { isDateLike } = require("./columnClassifier");

function parseRowDate(value) {
    if (value == null || value === "") return null;
    if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString();
    if (typeof value === "number" && value > 20000 && value < 60000) {
        // Excel serial date (days since 1899-12-30)
        const epoch = Date.UTC(1899, 11, 30) + value * 86400000;
        return new Date(epoch).toISOString();
    }
    const s = String(value).trim();
    // The import template writes dates day first (DD/MM/YYYY); Date.parse would read 05/03 as May 3.
    const dmy = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})(?:\s|$)/.exec(s);
    if (dmy) {
        let [day, month] = [Number(dmy[1]), Number(dmy[2])];
        // A second part over 12 can't be a month: the row was written month first.
        if (month > 12 && day <= 12) [day, month] = [month, day];
        // Two-digit years: up to this year → 20yy, later → 19yy (a "90" birthdate is 1990).
        const yy = Number(dmy[3]);
        const year = dmy[3].length === 2 ? (yy <= new Date().getUTCFullYear() % 100 ? 2000 + yy : 1900 + yy) : yy;
        const d = new Date(Date.UTC(year, month - 1, day));
        if (d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return null;
        return d.toISOString();
    }
    const t = Date.parse(s);
    if (Number.isFinite(t)) return new Date(t).toISOString();
    return null;
}

function normalizeBranchKey(value) {
    return String(value ?? "")
        .toLowerCase()
        .replace(/\s+/g, " ")
        .replace(/\bfight\b/g, "")
        .replace(/\bclub\b/g, "")
        .trim();
}

function fuzzyMatchLocation(branchRaw, locations) {
    const key = normalizeBranchKey(branchRaw);
    if (!key) return null;
    let best = null;
    let bestScore = 0;
    for (const loc of locations) {
        const name = normalizeBranchKey(loc.name);
        if (!name) continue;
        let score = 0;
        if (name === key) score = 1;
        else if (name.includes(key) || key.includes(name)) score = 0.85;
        else {
            const a = name.split(" ");
            const b = key.split(" ");
            const overlap = a.filter((w) => b.includes(w)).length;
            if (overlap) score = overlap / Math.max(a.length, b.length);
        }
        if (score > bestScore) {
            bestScore = score;
            best = loc;
        }
    }
    if (bestScore >= 0.5) {
        return { locationId: String(best._id), locationName: best.name, confidence: bestScore >= 0.85 ? "high" : "medium" };
    }
    return null;
}

const packageNameKey = (value) => String(value || "").trim().replace(/\s+/g, " ").toLowerCase();

function matchExistingPackage(parsed, packages, sheetName = "") {
    // A package with the sheet's exact name wins: terms alone can't tell two 12-month packages apart.
    const wanted = packageNameKey(sheetName || parsed?.raw);
    const named = wanted && packages.find((pkg) => packageNameKey(pkg.name) === wanted);
    if (named) {
        return { packageId: String(named._id), packageName: named.name, confidence: "high", action: "match" };
    }
    if (!parsed || !parsed.packageDuration) return null;
    const price = parsed.amountHint;
    let best = null;
    let bestScore = 0;
    for (const pkg of packages) {
        let score = 0;
        if (String(pkg.duration).toLowerCase() === String(parsed.packageDuration).toLowerCase()) score += 0.5;
        const freeze = Number(pkg.freezeLimitDays) || 0;
        if (freeze === (parsed.freezeDays || 0)) score += 0.2;
        if (Boolean(pkg.isShared) === Boolean(parsed.shared)) score += 0.1;
        if (parsed.sessionLimit && pkg.accessType === "sessions" && Number(pkg.sessionLimit) === parsed.sessionLimit) {
            score += 0.3;
        }
        if (price != null && Math.abs(Number(pkg.price) - price) <= Math.max(50, price * 0.05)) score += 0.2;
        if (score > bestScore) {
            bestScore = score;
            best = pkg;
        }
    }
    if (bestScore >= 0.6) {
        return {
            packageId: String(best._id),
            packageName: best.name,
            confidence: bestScore >= 0.8 ? "high" : "medium",
            action: "match",
        };
    }
    return null;
}

function cellAt(row, columnMap, role) {
    const idx = columnMap[role];
    if (idx == null) return null;
    return row[idx] != null ? row[idx] : null;
}

function buildDraftFromSheet({
    dataRows,
    headers = null,
    columnCount,
    fileName = "",
    locations = [],
    packages = [],
    defaultAssigneeUserId = null,
}) {
    const knownBranches = locations.map((l) => l.name);
    const classified = classifyColumns({ dataRows, headers, columnCount, knownBranches });

    // Allow medium-confidence core roles into the map for drafting; UI still flags them
    const effectiveMap = { ...classified.columnMap };
    for (const col of classified.columns) {
        if (col.role === "ignore") continue;
        if (effectiveMap[col.role] != null) continue;
        if (col.confidence === "medium" && ["name", "phone", "offer", "amount", "date", "branch"].includes(col.role)) {
            effectiveMap[col.role] = col.index;
        }
    }

    const branchValues = new Map();
    const packageValues = new Map();
    const rows = [];

    dataRows.forEach((rawRow, index) => {
        const line = index + 1;
        const nameRaw = cellAt(rawRow, effectiveMap, "name");
        const phoneRaw = cellAt(rawRow, effectiveMap, "phone");
        const offerRaw = cellAt(rawRow, effectiveMap, "offer");
        const amountRaw = cellAt(rawRow, effectiveMap, "amount");
        const branchRaw = cellAt(rawRow, effectiveMap, "branch");
        const dateRaw = cellAt(rawRow, effectiveMap, "date");
        const salesmanRaw = cellAt(rawRow, effectiveMap, "salesman");
        const coachRaw = cellAt(rawRow, effectiveMap, "coach");

        // Skip totally empty rows
        if ([nameRaw, phoneRaw, offerRaw, amountRaw].every((v) => v == null || v === "")) {
            return;
        }

        const names = splitSharedNames(nameRaw);
        const phone = normalizeMigrationPhone(phoneRaw);
        const amount = parseAmountValue(amountRaw);
        const offer = parseOfferText(offerRaw, Number.isFinite(amount) ? amount : null);
        const dateIso = parseRowDate(dateRaw);

        const branchText = branchRaw == null ? "" : String(branchRaw).trim();
        if (branchText) {
            const bKey = normalizeBranchKey(branchText) || branchText.toLowerCase();
            if (!branchValues.has(bKey)) {
                const match = fuzzyMatchLocation(branchText, locations);
                branchValues.set(bKey, {
                    sheetValue: branchText,
                    key: bKey,
                    match,
                    action: match ? "match" : "create",
                    createName: branchText.replace(/\s+/g, " ").trim(),
                    locationId: match?.locationId || null,
                });
            }
        }

        const pkgKey = packageKeyFromParsed(offer);
        if (pkgKey && (offer.kind === "membership" || offer.kind === "session_pack")) {
            if (!packageValues.has(pkgKey)) {
                const match = matchExistingPackage(offer, packages);
                packageValues.set(pkgKey, {
                    key: pkgKey,
                    label: suggestPackageName(offer),
                    parsed: {
                        kind: offer.kind,
                        duration: offer.packageDuration,
                        durationMonths: offer.durationMonths,
                        freezeDays: offer.freezeDays,
                        shared: offer.shared,
                        sessionLimit: offer.sessionLimit,
                        ptSessions: offer.ptSessions,
                        price: offer.amountHint,
                    },
                    match,
                    action: match ? "match" : "create",
                    packageId: match?.packageId || null,
                });
            }
        }

        let status = "ready";
        let confidence = "high";
        const issues = [];

        if (!names.primary) {
            status = "needs_review";
            confidence = "low";
            issues.push("Missing name");
        }
        if (!phone.phoneKey) {
            status = "needs_review";
            confidence = "low";
            issues.push("Missing or invalid phone");
        }
        if (offer.confidence === "low" || offer.kind === "unknown") {
            status = "needs_review";
            confidence = confidence === "high" ? "medium" : confidence;
            issues.push("Offer needs review");
        }
        if (effectiveMap.phone == null || effectiveMap.name == null) {
            status = "needs_review";
            confidence = "low";
            issues.push("Name/phone columns not confidently detected");
        }
        if (dateRaw != null && dateRaw !== "" && !isDateLike(dateRaw) && !dateIso) {
            status = "needs_review";
            issues.push("Date looks invalid");
        }

        // Drop-ins without phone still need review if no name
        if (offer.kind === "dropin" && phone.phoneKey && names.primary && offer.confidence !== "low") {
            if (status === "needs_review" && issues.length === 1 && issues[0] === "Offer needs review") {
                status = "ready";
                confidence = "high";
                issues.length = 0;
            }
        }

        rows.push({
            line,
            include: status !== "error",
            status,
            confidence,
            issues,
            name: names.primary,
            otherNames: names.others,
            phone: phone.display || String(phoneRaw ?? ""),
            phoneKey: phone.phoneKey,
            offerRaw: offer.raw,
            offerKind: offer.kind,
            offer,
            amount: Number.isFinite(amount) ? amount : offer.amountHint,
            branch: branchText,
            branchKey: branchText ? (normalizeBranchKey(branchText) || branchText.toLowerCase()) : "",
            date: dateIso,
            salesman: salesmanRaw == null ? "" : String(salesmanRaw).trim(),
            coach: coachRaw == null ? "" : String(coachRaw).trim(),
            packageKey: pkgKey,
            paymentMethod: offer.paymentMethod || "cash",
        });
    });

    return {
        fileName,
        columnMap: effectiveMap,
        columns: classified.columns,
        lowConfidenceColumns: classified.lowConfidenceColumns,
        branchMap: [...branchValues.values()],
        packageMap: [...packageValues.values()],
        rows,
        defaultAssigneeUserId,
        summary: {
            totalRows: rows.length,
            ready: rows.filter((r) => r.status === "ready").length,
            needsReview: rows.filter((r) => r.status === "needs_review").length,
            dropins: rows.filter((r) => r.offerKind === "dropin").length,
            memberships: rows.filter((r) => r.offerKind === "membership" || r.offerKind === "session_pack").length,
        },
    };
}

function recomputeRowStatus(row) {
    const issues = [];
    let status = "ready";
    let confidence = row.confidence || "high";
    if (!String(row.name || "").trim()) {
        issues.push("Missing name");
        status = "needs_review";
        confidence = "low";
    }
    if (!String(row.phoneKey || "").trim() && !String(row.phone || "").trim()) {
        issues.push("Missing phone");
        status = "needs_review";
        confidence = "low";
    }
    if (!row.offerKind || row.offerKind === "unknown") {
        issues.push("Offer needs review");
        if (status === "ready") status = "needs_review";
        if (confidence === "high") confidence = "medium";
    }
    return { ...row, status, confidence, issues };
}

module.exports = {
    buildDraftFromSheet,
    recomputeRowStatus,
    normalizeBranchKey,
    fuzzyMatchLocation,
    matchExistingPackage,
    parseRowDate,
};
