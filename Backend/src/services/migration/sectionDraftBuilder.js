const crypto = require("crypto");
const { readAllSheetsFromBuffer, trimMatrix } = require("./sheetReader");
const { splitWorkbookSections } = require("./sectionSplitter");
const { classifySectionEntity } = require("./sectionClassifier");
const {
    buildDraftFromSheet,
    recomputeRowStatus,
    parseRowDate,
    normalizeBranchKey,
    fuzzyMatchLocation,
    matchExistingPackage,
} = require("./draftBuilder");
const { normalizeMigrationPhone } = require("./phoneNormalize");
const { parseOfferText, packageKeyFromParsed, suggestPackageName } = require("./offerParser");
const { parseAmountValue } = require("./columnClassifier");
const { formatPackageDuration } = require("../../utils/packageDuration");
const { resolveSalesUserByLabel } = require("./resolveSalesUserByLabel");
const { resolveCoachUserByLabel } = require("./resolveCoachUserByLabel");

function registerBranch(branchValues, branchText, locations) {
    const trimmed = String(branchText || "").trim();
    if (!trimmed) return "";
    const key = normalizeBranchKey(trimmed) || trimmed.toLowerCase();
    if (!branchValues.has(key)) {
        const match = fuzzyMatchLocation(trimmed, locations);
        branchValues.set(key, {
            sheetValue: trimmed,
            key,
            action: match ? "match" : "create",
            createName: trimmed,
            locationId: match?.locationId || null,
        });
    }
    return key;
}

const ALL_BRANCHES_RE = /^(all|all\s+branches|all\s+locations|كل\s*الفروع|جميع\s*الفروع)$/i;

function parsePackageLocations(branchRaw, locations = [], branchValues = null) {
    const raw = String(branchRaw || "").trim();
    if (!raw || ALL_BRANCHES_RE.test(raw)) {
        return {
            branch: raw ? "All branches" : "",
            locationScope: "all",
            branchKeys: [],
        };
    }
    const parts = raw.split(/[,;|]+/).map((p) => p.trim()).filter(Boolean);
    if (!parts.length || (parts.length === 1 && ALL_BRANCHES_RE.test(parts[0]))) {
        return {
            branch: "All branches",
            locationScope: "all",
            branchKeys: [],
        };
    }
    const branchKeys = [];
    for (const part of parts) {
        const bKey = branchValues
            ? registerBranch(branchValues, part, locations)
            : (normalizeBranchKey(part) || part.toLowerCase());
        if (bKey && !branchKeys.includes(bKey)) branchKeys.push(bKey);
    }
    return {
        branch: parts.join(", "),
        locationScope: branchKeys.length ? "branches" : "all",
        branchKeys,
    };
}

function sectionId() {
    return crypto.randomBytes(8).toString("hex");
}

function cellAt(row, columnMap, role) {
    const idx = columnMap[role];
    if (idx == null) return null;
    return row[idx] != null ? row[idx] : null;
}

function baseRowStatus(issues) {
    if (!issues.length) return { status: "ready", confidence: "high", issues };
    const low = issues.some((i) => /missing|invalid/i.test(i));
    return {
        status: "needs_review",
        confidence: low ? "low" : "medium",
        issues,
    };
}

function buildSalesLedgerSection(ctx) {
    const built = buildDraftFromSheet({
        dataRows: ctx.dataRows,
        headers: ctx.headers,
        columnCount: ctx.columnCount,
        fileName: ctx.fileName,
        locations: ctx.locations,
        packages: ctx.packages,
        defaultAssigneeUserId: ctx.defaultAssigneeUserId,
    });
    const hasMixed = (built.summary.dropins || 0) > 0
        && (built.summary.memberships || 0) > 0;
    return {
        columns: built.columns,
        columnMap: built.columnMap,
        rows: built.rows,
        branchMap: built.branchMap,
        packageMap: built.packageMap,
        summary: built.summary,
        detectionOverride: hasMixed ? "mixed_rows" : null,
    };
}

function buildGenericPeopleRows(ctx, { requirePhone = true } = {}) {
    const { columnMap, dataRows, locations = [] } = ctx;
    const branchValues = new Map();
    const rows = [];
    dataRows.forEach((rawRow, index) => {
        const name = String(cellAt(rawRow, columnMap, "name") || "").trim();
        const phoneRaw = cellAt(rawRow, columnMap, "phone");
        const phone = normalizeMigrationPhone(phoneRaw);
        const gender = String(cellAt(rawRow, columnMap, "gender") || "").trim();
        const source = String(cellAt(rawRow, columnMap, "source") || "").trim();
        const statusValue = String(cellAt(rawRow, columnMap, "status") || "").trim();
        const email = String(cellAt(rawRow, columnMap, "email") || "").trim().toLowerCase();
        const branch = String(cellAt(rawRow, columnMap, "branch") || "").trim();
        const salesman = String(cellAt(rawRow, columnMap, "salesman") || "").trim();
        const coach = String(cellAt(rawRow, columnMap, "coach") || "").trim();
        const nationalId = String(cellAt(rawRow, columnMap, "nationalId") || "").trim();
        const birthdate = parseRowDate(cellAt(rawRow, columnMap, "birthdate"));
        const notes = String(cellAt(rawRow, columnMap, "notes") || "").trim();
        if (!name && !phone.phoneKey) return;
        const branchKey = registerBranch(branchValues, branch, locations);
        const issues = [];
        if (!name) issues.push("Missing name");
        if (requirePhone && !phone.phoneKey) issues.push("Missing or invalid phone");
        const st = baseRowStatus(issues);
        rows.push({
            line: index + 1,
            include: true,
            ...st,
            name,
            phone: phone.display || String(phoneRaw ?? ""),
            phoneKey: phone.phoneKey,
            email,
            gender,
            source,
            statusValue,
            nationalId,
            birthdate,
            notes,
            branch,
            branchKey,
            salesman,
            coach,
            offerKind: "guest",
        });
    });
    return { rows, branchMap: [...branchValues.values()] };
}

function buildMembersSection(ctx) {
    const { rows, branchMap } = buildGenericPeopleRows(ctx, { requirePhone: true });
    return {
        columns: ctx.columns,
        columnMap: ctx.columnMap,
        rows,
        branchMap,
        packageMap: [],
        summary: summarizeRows(rows),
    };
}

function buildContractsSection(ctx) {
    const { columnMap, dataRows, packages = [], locations = [] } = ctx;
    const packageValues = new Map();
    const branchValues = new Map();
    const rows = [];
    dataRows.forEach((rawRow, index) => {
        const name = String(cellAt(rawRow, columnMap, "name") || "").trim();
        const phone = normalizeMigrationPhone(cellAt(rawRow, columnMap, "phone"));
        const packageName = String(
            cellAt(rawRow, columnMap, "packageName")
            || cellAt(rawRow, columnMap, "offer")
            || ""
        ).trim();
        const amountRaw = cellAt(rawRow, columnMap, "amount");
        const amount = parseAmountValue(amountRaw);
        const start = parseRowDate(cellAt(rawRow, columnMap, "startDate") || cellAt(rawRow, columnMap, "date"));
        const end = parseRowDate(cellAt(rawRow, columnMap, "endDate"));
        const branch = String(cellAt(rawRow, columnMap, "branch") || "").trim();
        const salesman = String(cellAt(rawRow, columnMap, "salesman") || "").trim();
        const coach = String(cellAt(rawRow, columnMap, "coach") || "").trim();
        const payRaw = String(cellAt(rawRow, columnMap, "paymentMethod") || "").trim().toLowerCase();
        const paymentMethod = ["cash", "card", "wallet"].includes(payRaw) ? payRaw : "cash";
        const discountPercent = Number(cellAt(rawRow, columnMap, "discount")) || 0;
        const promotions = String(cellAt(rawRow, columnMap, "promotions") || "").trim();
        const notes = String(cellAt(rawRow, columnMap, "notes") || "").trim();
        if (!name && !phone.phoneKey && !packageName) return;

        const branchKey = registerBranch(branchValues, branch, locations);

        let packageKey = null;
        if (packageName) {
            const offer = parseOfferText(packageName, amount);
            packageKey = packageKeyFromParsed(offer) || `name:${packageName.toLowerCase()}`;
            if (!packageValues.has(packageKey)) {
                const match = matchExistingPackage(offer, packages)
                    || packages.find((p) => String(p.name || "").trim().toLowerCase() === packageName.toLowerCase());
                packageValues.set(packageKey, {
                    key: packageKey,
                    label: packageName,
                    action: match?._id || match?.packageId ? "match" : "create",
                    packageId: match?._id ? String(match._id) : (match?.packageId || null),
                    parsed: {
                        kind: offer.kind === "session_pack" ? "session_pack" : "membership",
                        duration: offer.packageDuration || formatPackageDuration(1),
                        durationMonths: offer.durationMonths || 1,
                        freezeDays: offer.freezeDays || 0,
                        shared: offer.shared,
                        sessionLimit: offer.sessionLimit || 0,
                        ptSessions: offer.ptSessions || 0,
                        price: amount,
                    },
                });
            }
        }

        const issues = [];
        if (!name) issues.push("Missing name");
        if (!phone.phoneKey) issues.push("Missing phone");
        if (!packageName) issues.push("Missing package");
        const st = baseRowStatus(issues);
        rows.push({
            line: index + 1,
            include: true,
            ...st,
            name,
            phone: phone.display || "",
            phoneKey: phone.phoneKey,
            offerRaw: packageName,
            offerKind: "membership",
            amount: Number.isFinite(amount) ? amount : null,
            date: start,
            endDate: end,
            branch,
            branchKey,
            salesman,
            coach,
            discountPercent,
            promotions,
            notes,
            packageKey,
            paymentMethod,
        });
    });
    return {
        columns: ctx.columns,
        columnMap: ctx.columnMap,
        rows,
        branchMap: [...branchValues.values()],
        packageMap: [...packageValues.values()],
        summary: summarizeRows(rows),
    };
}

function buildPackagesSection(ctx) {
    const { columnMap, dataRows, locations = [] } = ctx;
    const branchValues = new Map();
    const rows = [];
    dataRows.forEach((rawRow, index) => {
        const name = String(
            cellAt(rawRow, columnMap, "packageName")
            || cellAt(rawRow, columnMap, "name")
            || ""
        ).trim();
        const durationRaw = String(cellAt(rawRow, columnMap, "duration") || "").trim();
        const amountRaw = cellAt(rawRow, columnMap, "amount");
        const price = parseAmountValue(amountRaw);
        const freeze = Number(cellAt(rawRow, columnMap, "freeze")) || 0;
        const sessions = Number(cellAt(rawRow, columnMap, "sessions")) || 0;
        const freePtSessions = Number(cellAt(rawRow, columnMap, "freePt")) || 0;
        const invitationLimit = Number(cellAt(rawRow, columnMap, "invitations")) || 0;
        const renewalDiscountPercent = Number(cellAt(rawRow, columnMap, "discount")) || 0;
        const promotions = String(cellAt(rawRow, columnMap, "promotions") || "").trim();
        const description = String(cellAt(rawRow, columnMap, "notes") || "").trim();
        const activityRaw = String(cellAt(rawRow, columnMap, "activityType") || "").trim().toLowerCase();
        const activityType = activityRaw === "sessions" ? "sessions" : "gym";
        const accessRaw = String(cellAt(rawRow, columnMap, "accessType") || "").trim().toLowerCase();
        const accessType = accessRaw === "sessions" || sessions > 0 ? "sessions" : "unlimited";
        const sharedRaw = String(cellAt(rawRow, columnMap, "shared") || "").trim().toLowerCase();
        const isShared = /^(true|yes|1|نعم|مشترك)$/i.test(sharedRaw);
        const sharedMemberCount = isShared ? Math.min(10, Math.max(2, Number(cellAt(rawRow, columnMap, "sharedCount")) || 2)) : 2;
        const locInfo = parsePackageLocations(cellAt(rawRow, columnMap, "branch"), locations, branchValues);
        if (!name) return;
        const inferredDuration = !durationRaw && !sessions ? parseOfferText(name, price)?.packageDuration : "";
        const duration = durationRaw
            || inferredDuration
            || (sessions ? formatPackageDuration(Math.max(1, Math.ceil(sessions / 12))) : "");
        const issues = [];
        if (!name) issues.push("Missing package name");
        if (!duration && !sessions) issues.push("Missing duration");
        if (price == null || !Number.isFinite(price)) issues.push("Missing price");
        const st = baseRowStatus(issues);
        rows.push({
            line: index + 1,
            include: true,
            ...st,
            name,
            duration,
            amount: price,
            freezeDays: freeze,
            sessionLimit: sessions,
            freePtSessions,
            invitationLimit,
            renewalDiscountPercent,
            promotions,
            description,
            activityType,
            accessType,
            isShared,
            sharedMemberCount,
            branch: locInfo.branch,
            branchKeys: locInfo.branchKeys,
            locationScope: locInfo.locationScope,
            offerKind: accessType === "sessions" ? "session_pack" : "membership",
            packageKey: `pkg:${name.toLowerCase()}|${duration}|${price}`,
        });
    });
    const packageMap = rows.map((r) => ({
        key: r.packageKey,
        label: r.name,
        action: "create",
        packageId: null,
        parsed: {
            kind: r.offerKind,
            activityType: r.activityType || "gym",
            accessType: r.accessType || "unlimited",
            duration: r.duration,
            freezeDays: r.freezeDays,
            sessionLimit: r.sessionLimit,
            price: r.amount,
            shared: Boolean(r.isShared),
            sharedMemberCount: r.sharedMemberCount || 2,
            ptSessions: r.freePtSessions || 0,
            invitationLimit: r.invitationLimit || 0,
            renewalDiscountPercent: r.renewalDiscountPercent || 0,
            promotions: r.promotions || "",
            description: r.description || "",
            locationScope: r.locationScope || "all",
            branchKeys: r.branchKeys || [],
        },
    }));
    return {
        columns: ctx.columns,
        columnMap: ctx.columnMap,
        rows,
        branchMap: [...branchValues.values()],
        packageMap,
        summary: summarizeRows(rows),
    };
}

function buildLocationsSection(ctx) {
    const { columnMap, dataRows, locations } = ctx;
    const branchMap = [];
    const rows = [];
    dataRows.forEach((rawRow, index) => {
        const name = String(
            cellAt(rawRow, columnMap, "branch")
            || cellAt(rawRow, columnMap, "name")
            || ""
        ).trim();
        const code = String(cellAt(rawRow, columnMap, "locationCode") || "").trim();
        const mapsUrl = String(cellAt(rawRow, columnMap, "mapsUrl") || "").trim();
        const dropInPrice = parseAmountValue(cellAt(rawRow, columnMap, "dropInPrice"));
        if (!name) return;
        const match = fuzzyMatchLocation(name, locations);
        const key = normalizeBranchKey(name) || name.toLowerCase();
        branchMap.push({
            sheetValue: name,
            key,
            action: match ? "match" : "create",
            createName: name,
            locationId: match?.locationId || null,
            branch_location: mapsUrl,
            openGymDropInPrice: dropInPrice,
        });
        const issues = [];
        if (!name) issues.push("Missing location name");
        const st = baseRowStatus(issues);
        rows.push({
            line: index + 1,
            include: true,
            ...st,
            name,
            locationCode: code,
            mapsUrl,
            dropInPrice,
            branch: name,
            branchKey: key,
            offerKind: "location",
        });
    });
    return {
        columns: ctx.columns,
        columnMap: ctx.columnMap,
        rows,
        branchMap,
        packageMap: [],
        summary: summarizeRows(rows),
    };
}

function buildStaffSection(ctx) {
    const { columnMap, dataRows, locations = [] } = ctx;
    const branchValues = new Map();
    const rows = [];
    dataRows.forEach((rawRow, index) => {
        const name = String(cellAt(rawRow, columnMap, "name") || "").trim();
        const email = String(cellAt(rawRow, columnMap, "email") || "").trim().toLowerCase();
        const role = String(cellAt(rawRow, columnMap, "role") || "Sales").trim();
        const phone = normalizeMigrationPhone(cellAt(rawRow, columnMap, "phone"));
        const branch = String(cellAt(rawRow, columnMap, "branch") || "").trim();
        if (!name && !email) return;
        const branchKey = registerBranch(branchValues, branch, locations);
        const issues = [];
        if (!name) issues.push("Missing name");
        if (!email) issues.push("Missing email");
        const st = baseRowStatus(issues);
        rows.push({
            line: index + 1,
            include: true,
            ...st,
            name,
            email,
            role,
            phone: phone.display || "",
            phoneKey: phone.phoneKey,
            branch,
            branchKey,
            offerKind: "staff",
        });
    });
    return {
        columns: ctx.columns,
        columnMap: ctx.columnMap,
        rows,
        branchMap: [...branchValues.values()],
        packageMap: [],
        summary: summarizeRows(rows),
    };
}

function buildDropinsSection(ctx) {
    const { columnMap, dataRows, locations } = ctx;
    const branchValues = new Map();
    const rows = [];
    dataRows.forEach((rawRow, index) => {
        const name = String(cellAt(rawRow, columnMap, "name") || "").trim();
        const phone = normalizeMigrationPhone(cellAt(rawRow, columnMap, "phone"));
        const amountRaw = cellAt(rawRow, columnMap, "amount");
        const amount = parseAmountValue(amountRaw);
        const branchText = String(cellAt(rawRow, columnMap, "branch") || "").trim();
        const date = parseRowDate(cellAt(rawRow, columnMap, "date"));
        const offerRaw = String(cellAt(rawRow, columnMap, "offer") || "dropin").trim();
        if (!name && amount == null) return;
        if (branchText) {
            const key = normalizeBranchKey(branchText) || branchText.toLowerCase();
            if (!branchValues.has(key)) {
                const match = fuzzyMatchLocation(branchText, locations);
                branchValues.set(key, {
                    sheetValue: branchText,
                    key,
                    action: match ? "match" : "create",
                    createName: branchText,
                    locationId: match?.locationId || null,
                });
            }
        }
        const issues = [];
        if (amount == null || !Number.isFinite(amount)) issues.push("Missing amount");
        if (!branchText) issues.push("Missing branch");
        const st = baseRowStatus(issues);
        rows.push({
            line: index + 1,
            include: true,
            ...st,
            name,
            phone: phone.display || "",
            phoneKey: phone.phoneKey,
            amount,
            branch: branchText,
            branchKey: branchText ? (normalizeBranchKey(branchText) || branchText.toLowerCase()) : "",
            date,
            offerRaw,
            offerKind: "dropin",
            paymentMethod: "cash",
        });
    });
    return {
        columns: ctx.columns,
        columnMap: ctx.columnMap,
        rows,
        branchMap: [...branchValues.values()],
        packageMap: [],
        summary: summarizeRows(rows),
    };
}

function buildProductsSection(ctx) {
    const { columnMap, dataRows } = ctx;
    const rows = [];
    dataRows.forEach((rawRow, index) => {
        const name = String(
            cellAt(rawRow, columnMap, "productName")
            || cellAt(rawRow, columnMap, "name")
            || ""
        ).trim();
        const amountRaw = cellAt(rawRow, columnMap, "amount");
        const price = parseAmountValue(amountRaw);
        const sku = String(cellAt(rawRow, columnMap, "sku") || "").trim();
        const stock = Number(cellAt(rawRow, columnMap, "stock"));
        const category = String(cellAt(rawRow, columnMap, "category") || "").trim();
        if (!name) return;
        const issues = [];
        if (!name) issues.push("Missing product name");
        if (price == null || !Number.isFinite(price)) issues.push("Missing price");
        const st = baseRowStatus(issues);
        rows.push({
            line: index + 1,
            include: true,
            ...st,
            name,
            amount: price,
            sku,
            stock: Number.isFinite(stock) ? stock : null,
            category,
            offerKind: "product",
        });
    });
    return {
        columns: ctx.columns,
        columnMap: ctx.columnMap,
        rows,
        branchMap: [],
        packageMap: [],
        summary: summarizeRows(rows),
    };
}

function buildRetailSalesSection(ctx) {
    const { columnMap, dataRows } = ctx;
    const rows = [];
    dataRows.forEach((rawRow, index) => {
        const receipt = String(cellAt(rawRow, columnMap, "receipt") || "").trim();
        const amountRaw = cellAt(rawRow, columnMap, "amount");
        const amount = parseAmountValue(amountRaw);
        const date = parseRowDate(cellAt(rawRow, columnMap, "date"));
        const items = String(cellAt(rawRow, columnMap, "items") || "").trim();
        const paymentMethod = String(cellAt(rawRow, columnMap, "paymentMethod") || "cash").trim();
        const name = String(cellAt(rawRow, columnMap, "name") || "").trim();
        if (!receipt && amount == null) return;
        const issues = [];
        if (amount == null || !Number.isFinite(amount)) issues.push("Missing total");
        const st = baseRowStatus(issues);
        rows.push({
            line: index + 1,
            include: true,
            ...st,
            receipt,
            amount,
            date,
            items,
            paymentMethod,
            name,
            offerKind: "retail_sale",
        });
    });
    return {
        columns: ctx.columns,
        columnMap: ctx.columnMap,
        rows,
        branchMap: [],
        packageMap: [],
        summary: summarizeRows(rows),
    };
}

function buildSessionsSection(ctx) {
    const { columnMap, dataRows } = ctx;
    const rows = [];
    dataRows.forEach((rawRow, index) => {
        const name = String(
            cellAt(rawRow, columnMap, "sessionName")
            || cellAt(rawRow, columnMap, "name")
            || ""
        ).trim();
        const duration = Number(cellAt(rawRow, columnMap, "duration")) || 60;
        const capacity = Number(cellAt(rawRow, columnMap, "capacity")) || 0;
        const category = String(cellAt(rawRow, columnMap, "category") || "").trim();
        const description = String(cellAt(rawRow, columnMap, "notes") || "").trim();
        const dropInPrice = parseAmountValue(cellAt(rawRow, columnMap, "dropInPrice"));
        if (!name) return;
        const issues = [];
        if (!name) issues.push("Missing session name");
        const st = baseRowStatus(issues);
        rows.push({
            line: index + 1,
            include: true,
            ...st,
            name,
            duration,
            capacity,
            category,
            description,
            dropInPrice,
            offerKind: "session",
        });
    });
    return {
        columns: ctx.columns,
        columnMap: ctx.columnMap,
        rows,
        branchMap: [],
        packageMap: [],
        summary: summarizeRows(rows),
    };
}

function buildUnknownSection(ctx) {
    const rows = (ctx.dataRows || []).map((rawRow, index) => ({
        line: index + 1,
        include: false,
        status: "needs_review",
        confidence: "low",
        issues: ["Unknown table — set entity type or exclude"],
        raw: rawRow,
        offerKind: "unknown",
    }));
    return {
        columns: ctx.columns,
        columnMap: ctx.columnMap,
        rows,
        branchMap: [],
        packageMap: [],
        summary: summarizeRows(rows),
    };
}

function summarizeRows(rows) {
    const list = rows || [];
    return {
        totalRows: list.length,
        ready: list.filter((r) => r.status === "ready" && r.include !== false).length,
        needsReview: list.filter((r) => r.status === "needs_review" && r.include !== false).length,
        dropins: list.filter((r) => r.offerKind === "dropin").length,
        memberships: list.filter((r) => r.offerKind === "membership" || r.offerKind === "session_pack").length,
        included: list.filter((r) => r.include !== false && r.status !== "excluded").length,
    };
}

const BUILDERS = {
    sales_ledger: buildSalesLedgerSection,
    members: buildMembersSection,
    contracts: buildContractsSection,
    packages: buildPackagesSection,
    locations: buildLocationsSection,
    staff: buildStaffSection,
    dropins: buildDropinsSection,
    products: buildProductsSection,
    retail_sales: buildRetailSalesSection,
    sessions: buildSessionsSection,
    unknown: buildUnknownSection,
};

function buildSectionPayload(rawSection, meta, built) {
    const entityConfidence = meta.entityConfidence;
    const includeDefault = entityConfidence !== "low" && meta.entityType !== "unknown";
    const detection = built.detectionOverride || rawSection.detection;
    const rows = built.rows || [];
    const sectionStatus = !includeDefault
        ? "excluded"
        : rows.some((r) => r.include !== false && r.status === "needs_review")
            ? "needs_review"
            : "ready";
    const dataRows = rawSection.dataRows?.length
        ? rawSection.dataRows
        : trimMatrix(rawSection.matrix || []);

    return {
        id: sectionId(),
        sheetName: rawSection.sheetName,
        sheetIndex: rawSection.sheetIndex,
        startRow: rawSection.startRow,
        endRow: rawSection.endRow,
        detection,
        entityType: meta.entityType,
        entityConfidence,
        entityScore: meta.entityScore,
        include: includeDefault,
        status: sectionStatus,
        columns: built.columns || meta.columns,
        columnMap: built.columnMap || meta.columnMap,
        rows,
        rowsPreview: rows.slice(0, 20),
        sourceHeaders: rawSection.headers || null,
        sourceRows: dataRows,
        columnCount: rawSection.columnCount || dataRows.reduce((m, r) => Math.max(m, (r || []).length), 0),
        branchMap: built.branchMap || [],
        packageMap: built.packageMap || [],
        summary: built.summary || summarizeRows(rows),
    };
}

/**
 * Rebuild a section's columns/rows/maps after entity type or column remap.
 * Keeps id + sheet coordinates; requires sourceRows persisted at analyze time.
 */
function rebuildSection({
    section,
    entityType,
    columns = null,
    locations = [],
    packages = [],
    defaultAssigneeUserId = null,
    fileName = "",
    forceInclude = true,
}) {
    const nextType = entityType || section.entityType || "unknown";
    const dataRows = Array.isArray(section.sourceRows) ? section.sourceRows : [];
    const headers = section.sourceHeaders || null;
    const columnCount = section.columnCount
        || dataRows.reduce((m, r) => Math.max(m, (r || []).length), 0)
        || (section.columns || []).length;

    let metaColumns = columns;
    let metaColumnMap = null;

    if (Array.isArray(columns) && columns.length) {
        const map = {};
        for (const col of columns) {
            if (col.role !== "ignore" && !col.excluded) map[col.role] = col.index;
        }
        metaColumns = columns;
        metaColumnMap = map;
    } else {
        const { classifyColumns } = require("./columnClassifier");
        const classified = classifyColumns({
            dataRows,
            headers,
            columnCount,
            knownBranches: (locations || []).map((l) => l.name),
        });
        metaColumns = classified.columns;
        metaColumnMap = classified.columnMap;
    }

    const ctx = {
        fileName,
        headers,
        dataRows,
        columnCount,
        columns: metaColumns,
        columnMap: metaColumnMap,
        locations,
        packages,
        defaultAssigneeUserId,
    };

    const builder = BUILDERS[nextType] || buildUnknownSection;
    const built = builder(ctx);
    const rows = built.rows || [];
    const include = nextType === "unknown"
        ? false
        : (forceInclude || section.include !== false);
    const needs = rows.some((r) => r.include !== false && r.status === "needs_review");

    return {
        ...section,
        entityType: nextType,
        entityConfidence: nextType === "unknown"
            ? "low"
            : (section.entityConfidence === "low" ? "medium" : (section.entityConfidence || "medium")),
        include,
        status: !include ? "excluded" : (needs ? "needs_review" : "ready"),
        detection: built.detectionOverride || section.detection,
        columns: built.columns || metaColumns,
        columnMap: built.columnMap || metaColumnMap,
        rows,
        rowsPreview: rows.slice(0, 20),
        branchMap: built.branchMap || [],
        packageMap: built.packageMap || [],
        summary: built.summary || summarizeRows(rows),
        roleBlocked: false,
        roleBlockReason: "",
    };
}

async function buildDraftFromWorkbook({
    buffer,
    fileName = "",
    locations = [],
    packages = [],
    defaultAssigneeUserId = null,
    forcedEntityType = null,
}) {
    const sheets = await readAllSheetsFromBuffer(buffer, fileName);
    if (!sheets.length) {
        const error = new Error("Spreadsheet is empty");
        error.statusCode = 400;
        throw error;
    }

    const rawSections = splitWorkbookSections(sheets, { allowStackedSplit: !forcedEntityType });
    if (!rawSections.length) {
        const error = new Error("No tables detected in this spreadsheet");
        error.statusCode = 400;
        throw error;
    }

    const knownBranches = locations.map((l) => l.name);
    const { classifyColumns } = require("./columnClassifier");
    const sections = [];

    for (const raw of rawSections) {
        const dataRows = raw.dataRows?.length ? raw.dataRows : trimMatrix(raw.matrix || []);
        let meta;
        if (forcedEntityType && BUILDERS[forcedEntityType]) {
            const classified = classifyColumns({
                dataRows,
                headers: raw.headers,
                columnCount: raw.columnCount,
                knownBranches,
            });
            meta = {
                entityType: forcedEntityType,
                entityConfidence: "high",
                entityScore: 1,
                columns: classified.columns,
                columnMap: classified.columnMap,
            };
        } else {
            meta = classifySectionEntity({
                sheetName: raw.sheetName,
                headers: raw.headers,
                dataRows,
                columnCount: raw.columnCount,
                knownBranches,
            });
        }

        const ctx = {
            fileName,
            headers: raw.headers,
            dataRows,
            columnCount: raw.columnCount,
            columns: meta.columns,
            columnMap: meta.columnMap,
            locations,
            packages,
            defaultAssigneeUserId,
        };

        const builder = BUILDERS[meta.entityType] || buildUnknownSection;
        const built = builder(ctx);
        sections.push(buildSectionPayload(raw, meta, built));
    }

    const byType = {};
    for (const s of sections) {
        byType[s.entityType] = (byType[s.entityType] || 0) + 1;
    }

    return {
        fileName,
        defaultAssigneeUserId,
        sections,
        globalSummary: {
            sectionCount: sections.length,
            sheetCount: sheets.length,
            byEntityType: byType,
            readySections: sections.filter((s) => s.include && s.status === "ready").length,
            needsReviewSections: sections.filter((s) => s.include && s.status === "needs_review").length,
            excludedSections: sections.filter((s) => !s.include || s.status === "excluded").length,
            totalRows: sections.reduce((n, s) => n + (s.summary?.totalRows || 0), 0),
        },
    };
}

function recomputeSectionStatus(section) {
    const rows = section.rows || [];
    if (!section.include || section.entityType === "unknown") {
        return { ...section, status: "excluded" };
    }
    const needs = rows.some((r) => r.include !== false && r.status === "needs_review");
    return {
        ...section,
        status: needs ? "needs_review" : "ready",
        summary: summarizeRows(rows),
    };
}

async function validateStaffAssigneesForSections(sections) {
    const pendingStaff = [];
    for (const s of sections || []) {
        if (s.entityType === "staff" && s.include !== false && s.status !== "excluded") {
            for (const r of s.rows || []) {
                if (r.include !== false && r.status !== "excluded" && r.name) {
                    pendingStaff.push({
                        name: r.name,
                        email: r.email || "",
                        role: r.role || "Sales",
                    });
                }
            }
        }
    }

    const cache = new Map();
    const targetTypes = new Set(["members", "contracts", "sales_ledger", "dropins"]);

    for (const section of sections || []) {
        if (!targetTypes.has(section.entityType)) continue;
        for (const row of section.rows || []) {
            if (row.include === false || row.status === "excluded") continue;
            const issues = (row.issues || []).filter(
                (msg) => !/^Unmatched (sales rep|coach):/i.test(msg)
            );

            if (row.salesman && !row.salesmanId) {
                const hit = await resolveSalesUserByLabel(row.salesman, { cache, pendingStaff });
                if (!hit) {
                    issues.push(`Unmatched sales rep: ${row.salesman}`);
                } else if (!String(hit).startsWith("pending:")) {
                    // Show the matched person on the row instead of leaving it to the default.
                    row.salesmanId = hit;
                }
            }
            if (row.coach && !row.coachId) {
                const hit = await resolveCoachUserByLabel(row.coach, { cache, pendingStaff });
                if (!hit) {
                    issues.push(`Unmatched coach: ${row.coach}`);
                }
            }

            row.issues = issues;
            if (issues.length) {
                row.status = "needs_review";
                if (!row.confidence || row.confidence === "high") row.confidence = "medium";
            } else if (row.status === "needs_review") {
                row.status = "ready";
                row.confidence = "high";
            }
        }
        const updated = recomputeSectionStatus(section);
        section.status = updated.status;
        section.summary = updated.summary;
    }
    return sections;
}

module.exports = {
    buildDraftFromWorkbook,
    rebuildSection,
    recomputeSectionStatus,
    recomputeRowStatus,
    validateStaffAssigneesForSections,
    parsePackageLocations,
    BUILDERS,
    summarizeRows,
};
