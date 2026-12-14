const Location = require("../models/Location");
const Package = require("../models/Package");
const User = require("../models/User");
const MigrationDraft = require("../models/MigrationDraft");
const MigrationJob = require("../models/MigrationJob");
const {
    buildDraftFromWorkbook,
    rebuildSection,
    recomputeSectionStatus,
    recomputeRowStatus,
    validateStaffAssigneesForSections,
    parsePackageLocations,
    summarizeRows,
} = require("../services/migration/sectionDraftBuilder");
const { normalizeMigrationPhone } = require("../services/migration/phoneNormalize");
const {
    parseOfferText,
    packageKeyFromParsed,
    suggestPackageName,
} = require("../services/migration/offerParser");
const { ENTITY_TYPES, COMMIT_ORDER } = require("../services/migration/entityRegistry");
const { buildTemplateWorkbookBuffer, buildMasterGuideWorkbookBuffer } = require("../services/migration/templateGenerator");
const {
    presentMigrationJob,
    startMigrationJob,
} = require("../services/migration/commitRunner");
const {
    applyRoleEntityGates,
    roleCanUseEntity,
    allowedEntityTypesForRole,
} = require("../services/migration/roleEntityAllow");
const {
    replaceAllSectionRows,
    replaceSectionRows,
    hydrateDraftSections,
    loadSectionRows,
} = require("../services/migration/draftRowsStore");
const { getTenantId } = require("../context/tenantContext");
const { listUndoableImports, undoImport } = require("../services/migration/importUndo");

const IMPORT_ROLES = ["Owner", "General Manager", "Accountant"];

function stripRowsForDraftDoc(section) {
    const plain = typeof section.toObject === "function" ? section.toObject() : { ...section };
    const rows = plain.rows || [];
    return {
        ...plain,
        rows: [],
        rowsPreview: rows.slice(0, 20),
        summary: plain.summary || summarizeRows(rows),
    };
}

const SALES_SECTION_TYPES = new Set(["sales_ledger", "members", "contracts", "dropins"]);

function salesLabelKey(value) {
    return String(value ?? "").trim().toLowerCase().replace(/\s+/g, " ");
}

function includedSalesRows(sections) {
    return (sections || [])
        .filter((s) => s.include !== false && s.status !== "excluded" && SALES_SECTION_TYPES.has(s.entityType))
        .flatMap((s) => (s.rows || []).filter((r) => r.include !== false && r.status !== "excluded"));
}

function rowsWithoutSalesRep(sections) {
    return includedSalesRows(sections).filter((r) => !r.salesmanId).length;
}

/** The one sales rep every row of the sheet names, or null. */
function singleSheetSalesRep(sections) {
    const ids = new Set(includedSalesRows(sections).map((r) => (r.salesmanId ? String(r.salesmanId) : "")));
    return ids.size === 1 && !ids.has("") ? [...ids][0] : null;
}

async function presentDraft(draft, { role, hydrate = true } = {}) {
    const assigneeLocked = role === "Sales";
    let sections = hydrate
        ? await hydrateDraftSections(draft, { fullRows: true })
        : (draft.sections || []).map((s) => (typeof s.toObject === "function" ? s.toObject() : { ...s }));

    sections = sections.map((s) => ({
        ...s,
        lowConfidenceColumns: (s.columns || []).filter(
            (c) => c.role !== "ignore" && (c.confidence !== "high" || c.excluded)
        ),
    }));

    // Legacy single-section fallback for old drafts
    const legacyRows = draft.rows || [];
    if (!sections.length && legacyRows.length) {
        sections.push({
            id: "legacy",
            sheetName: "Sheet1",
            sheetIndex: 0,
            startRow: 1,
            endRow: legacyRows.length,
            detection: "worksheet",
            entityType: "sales_ledger",
            entityConfidence: "medium",
            include: true,
            status: "needs_review",
            columnMap: draft.columnMap || {},
            columns: draft.columns || [],
            branchMap: draft.branchMap || [],
            packageMap: draft.packageMap || [],
            rows: legacyRows,
            summary: draft.summary || {},
            lowConfidenceColumns: (draft.columns || []).filter(
                (c) => c.role !== "ignore" && (c.confidence !== "high" || c.excluded)
            ),
        });
    }

    return {
        draftId: String(draft._id),
        status: draft.status,
        fileName: draft.fileName,
        createdAt: draft.createdAt,
        updatedAt: draft.updatedAt,
        assigneeUserId: draft.assigneeUserId ? String(draft.assigneeUserId) : null,
        assigneeLocked,
        sections,
        globalSummary: draft.globalSummary || {},
        columnMap: sections[0]?.columnMap || {},
        columns: sections[0]?.columns || [],
        branchMap: sections[0]?.branchMap || [],
        packageMap: sections[0]?.packageMap || [],
        rows: sections[0]?.rows || [],
        summary: sections[0]?.summary || {},
        jobId: draft.jobId ? String(draft.jobId) : null,
        entityTypes: ENTITY_TYPES,
        allowedEntityTypes: allowedEntityTypesForRole(role),
    };
}

function defaultAssigneeFor(user) {
    if (user.role === "Sales" || user.role === "Sales Manager") {
        return user._id || user.id;
    }
    return null;
}

function refreshGlobalSummary(sections) {
    const byType = {};
    for (const s of sections || []) {
        byType[s.entityType] = (byType[s.entityType] || 0) + 1;
    }
    return {
        sectionCount: (sections || []).length,
        byEntityType: byType,
        readySections: (sections || []).filter((s) => s.include && s.status === "ready").length,
        needsReviewSections: (sections || []).filter((s) => s.include && s.status === "needs_review").length,
        excludedSections: (sections || []).filter((s) => !s.include || s.status === "excluded").length,
        totalRows: (sections || []).reduce((n, s) => n + (s.summary?.totalRows || 0), 0),
    };
}

function patchSectionRows(section, rowPatches) {
    const byLine = new Map((section.rows || []).map((r) => [r.line, r]));
    let maxLine = (section.rows || []).reduce((m, r) => Math.max(m, Number(r.line) || 0), 0);
    for (const patch of rowPatches) {
        let current = patch.line != null ? byLine.get(patch.line) : null;
        if (!current && patch.isNew) {
            maxLine += 1;
            const newLine = patch.line || maxLine;
            current = {
                line: newLine,
                include: true,
                status: "needs_review",
                confidence: "medium",
                issues: [],
                offerKind: section.entityType === "contracts" ? "membership"
                    : section.entityType === "packages" ? "membership"
                        : section.entityType === "members" ? "guest"
                            : section.entityType === "staff" ? "staff"
                                : section.entityType === "locations" ? "location"
                                    : section.entityType === "sessions" ? "session"
                                        : section.entityType === "products" ? "product"
                                            : section.entityType === "dropins" ? "dropin"
                                                : "unknown",
            };
            byLine.set(newLine, current);
        }
        if (!current) continue;
        if (patch.include != null) current.include = Boolean(patch.include);
        if (patch.name != null) current.name = String(patch.name).trim();
        if (patch.email != null) current.email = String(patch.email).trim().toLowerCase();
        if (patch.role != null) current.role = String(patch.role).trim();
        if (patch.phone != null) {
            current.phone = String(patch.phone).trim();
            const normalized = normalizeMigrationPhone(current.phone);
            current.phoneKey = normalized.phoneKey;
            current.phone = normalized.display || current.phone;
        }
        if (patch.amount !== undefined) current.amount = patch.amount === "" || patch.amount == null ? null : Number(patch.amount);
        if (patch.branch != null) {
            current.branch = String(patch.branch).trim();
            current.branchKey = current.branch.toLowerCase().replace(/\s+/g, " ");
        }
        if (patch.date !== undefined) current.date = patch.date || null;
        if (patch.endDate !== undefined) current.endDate = patch.endDate || null;
        if (patch.paymentMethod != null) current.paymentMethod = String(patch.paymentMethod).toLowerCase();
        if (patch.salesman != null) current.salesman = String(patch.salesman).trim();
        if (patch.salesmanId !== undefined) current.salesmanId = patch.salesmanId || null;
        if (patch.coach != null) current.coach = String(patch.coach).trim();
        if (patch.coachId !== undefined) current.coachId = patch.coachId || null;
        if (patch.duration != null) current.duration = String(patch.duration);
        if (patch.category != null) current.category = String(patch.category);
        if (patch.receipt != null) current.receipt = String(patch.receipt);
        if (patch.items != null) current.items = String(patch.items);
        if (patch.sku != null) current.sku = String(patch.sku);
        if (patch.locationCode != null) current.locationCode = String(patch.locationCode).trim();
        if (patch.freezeDays !== undefined) current.freezeDays = Number(patch.freezeDays) || 0;
        if (patch.sessionLimit !== undefined) current.sessionLimit = Number(patch.sessionLimit) || 0;
        if (patch.freePtSessions !== undefined) current.freePtSessions = Number(patch.freePtSessions) || 0;
        if (patch.invitationLimit !== undefined) current.invitationLimit = Number(patch.invitationLimit) || 0;
        if (patch.renewalDiscountPercent !== undefined) current.renewalDiscountPercent = Number(patch.renewalDiscountPercent) || 0;
        if (patch.discountPercent !== undefined) current.discountPercent = Number(patch.discountPercent) || 0;
        if (patch.promotions != null) current.promotions = String(patch.promotions).trim();
        if (patch.description != null) current.description = String(patch.description).trim();
        if (patch.activityType != null) current.activityType = String(patch.activityType).trim().toLowerCase() === "sessions" ? "sessions" : "gym";
        if (patch.accessType != null) current.accessType = String(patch.accessType).trim().toLowerCase() === "sessions" ? "sessions" : "unlimited";
        if (patch.isShared !== undefined) current.isShared = Boolean(patch.isShared);
        if (patch.sharedMemberCount !== undefined) current.sharedMemberCount = Math.min(10, Math.max(2, Number(patch.sharedMemberCount) || 2));
        if (patch.mapsUrl != null) current.mapsUrl = String(patch.mapsUrl).trim();
        if (patch.dropInPrice !== undefined) current.dropInPrice = patch.dropInPrice === "" || patch.dropInPrice == null ? null : Number(patch.dropInPrice);
        if (patch.notes != null) current.notes = String(patch.notes).trim();
        if (patch.gender != null) current.gender = String(patch.gender).trim();
        if (patch.birthdate !== undefined) current.birthdate = patch.birthdate || null;
        if (patch.nationalId != null) current.nationalId = String(patch.nationalId).trim();
        if (patch.source != null) current.source = String(patch.source).trim();
        if (patch.stock !== undefined) current.stock = patch.stock === "" || patch.stock == null ? null : Number(patch.stock);
        if (patch.capacity !== undefined) current.capacity = Number(patch.capacity) || 0;
        if (patch.offerKind != null) current.offerKind = patch.offerKind;
        if (patch.offerRaw != null) {
            current.offerRaw = String(patch.offerRaw);
            const offer = parseOfferText(current.offerRaw, current.amount);
            current.offer = offer;
            current.offerKind = patch.offerKind || offer.kind;
            current.packageKey = packageKeyFromParsed(offer) || `name:${current.offerRaw.toLowerCase()}`;
            current.paymentMethod = offer.paymentMethod || current.paymentMethod || "cash";
        }
        if (section.entityType === "packages" && current.name) {
            current.offerKind = Number(current.sessionLimit) > 0 ? "session_pack" : "membership";
            current.packageKey = `pkg:${current.name.toLowerCase()}|${current.duration || ""}|${current.amount ?? ""}`;
            const locInfo = parsePackageLocations(current.branch);
            current.locationScope = locInfo.locationScope;
            current.branchKeys = locInfo.branchKeys;
        }

        if (patch.include === false || patch.status === "excluded") {
            current.include = false;
            current.status = "excluded";
        } else if (section.entityType === "sales_ledger" || section.entityType === "contracts" || section.entityType === "dropins") {
            const next = recomputeRowStatus(current);
            current.status = next.status;
            current.confidence = next.confidence;
            current.issues = next.issues;
        } else {
            const issues = [];
            if (section.entityType === "staff") {
                if (!current.name) issues.push("Missing name");
                if (!current.email) issues.push("Missing email");
            } else if (section.entityType === "members") {
                if (!current.name) issues.push("Missing name");
                if (!current.phoneKey && !current.phone) issues.push("Missing phone");
            } else if (section.entityType === "packages") {
                if (!current.name) issues.push("Missing package name");
                if (!current.duration && !(Number(current.sessionLimit) > 0)) issues.push("Missing duration");
                if (current.amount == null || !Number.isFinite(Number(current.amount))) issues.push("Missing price");
            } else if (section.entityType === "locations") {
                if (!current.name) issues.push("Missing location name");
            } else if (section.entityType === "sessions") {
                if (!current.name) issues.push("Missing session name");
            } else if (section.entityType === "products") {
                if (!current.name) issues.push("Missing product name");
                if (current.amount == null || !Number.isFinite(Number(current.amount))) issues.push("Missing price");
            } else if (section.entityType === "retail_sales") {
                if (!current.items && !current.name) issues.push("Missing item");
                if (current.amount == null || !Number.isFinite(Number(current.amount))) issues.push("Missing amount");
            }
            current.issues = issues;
            current.status = issues.length ? "needs_review" : "ready";
            current.confidence = issues.length ? "low" : "high";
        }
    }
    section.rows = [...byLine.values()].sort((a, b) => a.line - b.line);
    if (section.entityType === "packages") {
        section.packageMap = section.rows
            .filter((r) => r.include !== false && r.status !== "excluded" && r.name)
            .map((r) => ({
                key: r.packageKey,
                label: r.name,
                action: "create",
                packageId: null,
                parsed: {
                    kind: r.offerKind || (Number(r.sessionLimit) > 0 ? "session_pack" : "membership"),
                    activityType: r.activityType || "gym",
                    accessType: r.accessType || (Number(r.sessionLimit) > 0 ? "sessions" : "unlimited"),
                    duration: r.duration || "1 month",
                    freezeDays: r.freezeDays || 0,
                    sessionLimit: r.sessionLimit || 0,
                    ptSessions: r.freePtSessions || 0,
                    invitationLimit: r.invitationLimit || 0,
                    renewalDiscountPercent: r.renewalDiscountPercent || 0,
                    promotions: r.promotions || "",
                    description: r.description || "",
                    locationScope: r.locationScope || "all",
                    branchKeys: r.branchKeys || [],
                    price: r.amount,
                    shared: Boolean(r.isShared),
                    sharedMemberCount: r.sharedMemberCount || 2,
                },
            }));
    }
    section.summary = summarizeRows(section.rows);
    return recomputeSectionStatus(section);
}

const analyzeMigration = async (req, res) => {
    try {
        if (!req.file?.buffer) {
            return res.status(400).json({ message: "Please upload a CSV file" });
        }
        if (!/\.csv$/i.test(req.file.originalname || "")) {
            return res.status(400).json({ message: "Only .csv files are allowed" });
        }

        const locations = await Location.find({}).select("_id name locationId").lean();
        const packages = await Package.find({ isActive: { $ne: false }, hasException: { $ne: true } })
            .select("_id name duration price freezeLimitDays isShared accessType sessionLimit")
            .lean();

        const built = await buildDraftFromWorkbook({
            buffer: req.file.buffer,
            fileName: req.file.originalname || "upload.xlsx",
            locations,
            packages,
            defaultAssigneeUserId: defaultAssigneeFor(req.user),
        });

        const gated = applyRoleEntityGates(built.sections, req.user.role);
        await validateStaffAssigneesForSections(gated);
        const assigneeUserId = req.user.role === "Sales"
            ? (req.user._id || req.user.id)
            : (singleSheetSalesRep(gated) || built.defaultAssigneeUserId || null);

        const sectionsForDoc = gated.map(stripRowsForDraftDoc);
        const draft = await MigrationDraft.create({
            status: "review",
            fileName: built.fileName,
            createdBy: req.user._id || req.user.id,
            assigneeUserId,
            sections: sectionsForDoc,
            globalSummary: refreshGlobalSummary(gated),
            summary: refreshGlobalSummary(gated),
        });

        await replaceAllSectionRows(draft._id, gated);

        res.status(201).json(await presentDraft(draft, { role: req.user.role }));
    } catch (err) {
        const status = err.statusCode || 500;
        res.status(status).json({ message: err.message || "Could not analyze spreadsheet" });
    }
};

const analyzeMultiMigration = async (req, res) => {
    try {
        const filesObj = req.files || {};
        const tableKeys = COMMIT_ORDER.filter((type) => Array.isArray(filesObj[type]) && filesObj[type][0]?.buffer);
        if (!tableKeys.length) {
            return res.status(400).json({ message: "Please upload at least one table spreadsheet" });
        }

        const existingLocations = await Location.find({}).select("_id name locationId").lean();
        const existingPackages = await Package.find({ isActive: { $ne: false }, hasException: { $ne: true } })
            .select("_id name duration price freezeLimitDays isShared accessType sessionLimit")
            .lean();

        const pendingLocations = [...existingLocations];
        const pendingPackages = [...existingPackages];
        const allSections = [];
        const fileNames = [];

        for (const entityType of tableKeys) {
            const file = filesObj[entityType][0];
            if (!/\.csv$/i.test(file.originalname || "")) {
                return res.status(400).json({ message: "Only .csv files are allowed" });
            }
            fileNames.push(file.originalname || `${entityType}.csv`);
            const built = await buildDraftFromWorkbook({
                buffer: file.buffer,
                fileName: file.originalname || `${entityType}.xlsx`,
                locations: pendingLocations,
                packages: pendingPackages,
                defaultAssigneeUserId: defaultAssigneeFor(req.user),
                forcedEntityType: entityType,
            });
            for (const sec of built.sections || []) {
                allSections.push(sec);
                if (entityType === "locations") {
                    for (const r of sec.rows || []) {
                        if (r.name && !pendingLocations.some((l) => l.name.toLowerCase() === r.name.toLowerCase())) {
                            pendingLocations.push({ _id: null, name: r.name, locationId: r.locationCode || null });
                        }
                    }
                }
                if (entityType === "packages") {
                    for (const r of sec.rows || []) {
                        if (r.name && !pendingPackages.some((p) => p.name.toLowerCase() === r.name.toLowerCase())) {
                            pendingPackages.push({
                                _id: null,
                                name: r.name,
                                duration: r.duration,
                                price: r.amount,
                                freezeLimitDays: r.freezeDays || 0,
                                sessionLimit: r.sessionLimit || 0,
                            });
                        }
                    }
                }
            }
        }

        const gated = applyRoleEntityGates(allSections, req.user.role);
        await validateStaffAssigneesForSections(gated);

        const assigneeUserId = req.user.role === "Sales"
            ? (req.user._id || req.user.id)
            : (singleSheetSalesRep(gated) || defaultAssigneeFor(req.user));

        const sectionsForDoc = gated.map(stripRowsForDraftDoc);
        const draft = await MigrationDraft.create({
            status: "review",
            fileName: fileNames.length === 1 ? fileNames[0] : `${fileNames.length} tables (${fileNames[0]}...)`,
            createdBy: req.user._id || req.user.id,
            assigneeUserId,
            sections: sectionsForDoc,
            globalSummary: refreshGlobalSummary(gated),
            summary: refreshGlobalSummary(gated),
        });

        await replaceAllSectionRows(draft._id, gated);

        res.status(201).json(await presentDraft(draft, { role: req.user.role }));
    } catch (err) {
        const status = err.statusCode || 500;
        res.status(status).json({ message: err.message || "Could not analyze uploaded tables" });
    }
};

const downloadMigrationTemplate = async (req, res) => {
    try {
        if (req.params.entityType === "guide") {
            const buffer = await buildMasterGuideWorkbookBuffer();
            res.setHeader("Content-Type", "text/csv; charset=utf-8");
            res.setHeader("Content-Disposition", 'attachment; filename="00_IMPORT_GUIDE.csv"');
            return res.send(buffer);
        }
        const { buffer, fileName } = await buildTemplateWorkbookBuffer(req.params.entityType);
        res.setHeader("Content-Type", "text/csv; charset=utf-8");
        res.setHeader("Content-Disposition", `attachment; filename="${fileName}"`);
        res.send(buffer);
    } catch (err) {
        const status = err.statusCode || 500;
        res.status(status).json({ message: err.message || "Could not generate template" });
    }
};

const getMigrationDraft = async (req, res) => {
    try {
        const draft = await MigrationDraft.findById(req.params.draftId);
        if (!draft) return res.status(404).json({ message: "Draft not found" });
        if (req.user.role === "Sales" && String(draft.createdBy) !== String(req.user._id || req.user.id)) {
            return res.status(403).json({ message: "You can only open your own import drafts" });
        }
        res.json(await presentDraft(draft, { role: req.user.role }));
    } catch (err) {
        res.status(500).json({ message: err.message });
    }
};

/**
 * Every draft PATCH reads all stored rows, edits them and writes them all back.
 * Two PATCHes on the same draft at once (e.g. skipping several rows quickly)
 * would each start from the same rows and the last write would erase the other
 * edits. Run them one after another per draft.
 */
const draftPatchQueues = new Map();

function withDraftLock(draftId, task) {
    const key = String(draftId);
    const previous = draftPatchQueues.get(key) || Promise.resolve();
    const run = previous.catch(() => {}).then(task);
    const tail = run.catch(() => {});
    draftPatchQueues.set(key, tail);
    tail.then(() => {
        if (draftPatchQueues.get(key) === tail) draftPatchQueues.delete(key);
    });
    return run;
}

const patchMigrationDraft = (req, res) => withDraftLock(req.params.draftId, () => applyMigrationDraftPatch(req, res));

const applyMigrationDraftPatch = async (req, res) => {
    try {
        const draft = await MigrationDraft.findById(req.params.draftId);
        if (!draft) return res.status(404).json({ message: "Draft not found" });
        if (draft.status !== "review") {
            return res.status(400).json({ message: "This draft can no longer be edited" });
        }
        if (req.user.role === "Sales" && String(draft.createdBy) !== String(req.user._id || req.user.id)) {
            return res.status(403).json({ message: "You can only edit your own import drafts" });
        }

        const body = req.body || {};
        const locations = await Location.find({}).select("_id name locationId").lean();
        const packages = await Package.find({ isActive: { $ne: false }, hasException: { $ne: true } })
            .select("_id name duration price freezeLimitDays isShared accessType sessionLimit")
            .lean();

        if (body.assigneeUserId !== undefined) {
            if (req.user.role === "Sales") {
                draft.assigneeUserId = req.user._id || req.user.id;
            } else if (body.assigneeUserId) {
                const user = await User.findById(body.assigneeUserId).select("_id role").lean();
                if (!user) return res.status(400).json({ message: "Assignee not found" });
                draft.assigneeUserId = user._id;
            } else {
                draft.assigneeUserId = null;
            }
        }

        if (Array.isArray(body.sections)) {
            const rebuilt = body.sections.map((s) => recomputeSectionStatus(s));
            for (const s of rebuilt) {
                await replaceSectionRows(draft._id, s.id, s.rows || []);
            }
            draft.sections = rebuilt.map(stripRowsForDraftDoc);
        }

        if (body.sectionId && draft.sections?.length) {
            const idx = draft.sections.findIndex((s) => s.id === body.sectionId);
            if (idx < 0) return res.status(404).json({ message: "Section not found" });

            let section = typeof draft.sections[idx].toObject === "function"
                ? draft.sections[idx].toObject()
                : { ...draft.sections[idx] };
            const storedRows = await loadSectionRows(draft._id, section.id);
            if (storedRows.length) section.rows = storedRows;

            const entityChanging = body.entityType
                && ENTITY_TYPES.includes(body.entityType)
                && body.entityType !== section.entityType;
            const columnsChanging = Array.isArray(body.columns);

            if (entityChanging || columnsChanging) {
                if (entityChanging && !roleCanUseEntity(req.user.role, body.entityType)) {
                    return res.status(403).json({
                        message: `Your role cannot import ${body.entityType} tables`,
                    });
                }

                let nextColumns = null;
                if (columnsChanging) {
                    const forceInclude = new Set(
                        Array.isArray(body.forceIncludeColumns)
                            ? body.forceIncludeColumns.map(Number)
                            : []
                    );
                    nextColumns = body.columns.map((col) => {
                        const role = col.role || "ignore";
                        let excluded = Boolean(col.excluded) || role === "ignore";
                        if (forceInclude.has(Number(col.index)) && role !== "ignore") excluded = false;
                        if (
                            !forceInclude.has(Number(col.index))
                            && role !== "ignore"
                            && col.confidence === "low"
                            && col.excluded !== false
                        ) {
                            excluded = true;
                        }
                        return {
                            index: col.index,
                            header: col.header ?? null,
                            role,
                            score: Number(col.score) || 0,
                            confidence: col.confidence || "low",
                            excluded,
                            sampleValues: col.sampleValues || [],
                        };
                    });
                }

                section = rebuildSection({
                    section,
                    entityType: entityChanging ? body.entityType : section.entityType,
                    columns: nextColumns,
                    locations,
                    packages,
                    defaultAssigneeUserId: draft.assigneeUserId,
                    fileName: draft.fileName,
                    forceInclude: body.include != null ? Boolean(body.include) : true,
                });

                if (body.include != null) section.include = Boolean(body.include);
                if (!roleCanUseEntity(req.user.role, section.entityType) && section.entityType !== "unknown") {
                    section.include = false;
                    section.status = "excluded";
                    section.roleBlocked = true;
                    section.roleBlockReason = `Your role cannot import ${section.entityType} tables`;
                }

                await replaceSectionRows(draft._id, section.id, section.rows || []);
                draft.sections[idx] = stripRowsForDraftDoc(recomputeSectionStatus(section));
            } else {
                if (body.include != null) {
                    section.include = Boolean(body.include);
                }
                if (body.entityType && ENTITY_TYPES.includes(body.entityType)) {
                    if (!roleCanUseEntity(req.user.role, body.entityType) && body.entityType !== "unknown") {
                        return res.status(403).json({
                            message: `Your role cannot import ${body.entityType} tables`,
                        });
                    }
                }
                if (Array.isArray(body.branchMap)) section.branchMap = body.branchMap;
                if (Array.isArray(body.packageMap)) section.packageMap = body.packageMap;
                if (Array.isArray(body.rows)) {
                    section = patchSectionRows(section, body.rows);
                    await replaceSectionRows(draft._id, section.id, section.rows || []);
                }
                section = recomputeSectionStatus(section);
                draft.sections[idx] = stripRowsForDraftDoc(section);
            }
        }

        if (Array.isArray(body.rows) && !body.sectionId && draft.sections?.length) {
            const first = typeof draft.sections[0].toObject === "function"
                ? draft.sections[0].toObject()
                : { ...draft.sections[0] };
            first.rows = await loadSectionRows(draft._id, first.id);
            const patched = patchSectionRows(first, body.rows);
            await replaceSectionRows(draft._id, patched.id, patched.rows || []);
            draft.sections[0] = stripRowsForDraftDoc(patched);
        }

        const hydrated = await hydrateDraftSections(draft, { fullRows: true });
        // One pick per sales name in the sheet: [{ label, userId }] re-points every row with that name.
        if (Array.isArray(body.salesmanMap) && req.user.role !== "Sales") {
            for (const pick of body.salesmanMap) {
                const userId = pick?.userId ? String(pick.userId) : null;
                // Same people the review's sales pickers list.
                if (userId && !(await User.exists({ _id: userId, role: { $in: ["Sales", "Sales Manager", "Owner", "General Manager"] } }))) {
                    return res.status(400).json({ message: "Sales rep not found" });
                }
                const label = salesLabelKey(pick?.label);
                if (!label) continue;
                for (const section of hydrated) {
                    for (const row of section.rows || []) {
                        if (salesLabelKey(row.salesman) === label) row.salesmanId = userId;
                    }
                }
            }
        }
        await validateStaffAssigneesForSections(hydrated);
        await replaceAllSectionRows(draft._id, hydrated);
        draft.sections = hydrated.map(stripRowsForDraftDoc);
        draft.globalSummary = refreshGlobalSummary(hydrated);
        draft.summary = draft.globalSummary;
        draft.markModified("sections");
        draft.markModified("globalSummary");
        draft.markModified("summary");
        await draft.save();

        res.json(await presentDraft(draft, { role: req.user.role }));
    } catch (err) {
        res.status(500).json({ message: err.message });
    }
};

const confirmMigrationDraft = (req, res) => withDraftLock(req.params.draftId, () => applyMigrationDraftConfirm(req, res));

const applyMigrationDraftConfirm = async (req, res) => {
    try {
        const draft = await MigrationDraft.findById(req.params.draftId);
        if (!draft) return res.status(404).json({ message: "Draft not found" });
        if (draft.status !== "review") {
            return res.status(400).json({ message: "Draft is not awaiting confirmation" });
        }
        if (req.user.role === "Sales" && String(draft.createdBy) !== String(req.user._id || req.user.id)) {
            return res.status(403).json({ message: "You can only confirm your own import drafts" });
        }

        if (req.user.role === "Sales") {
            draft.assigneeUserId = req.user._id || req.user.id;
        }

        let sections = draft.sections?.length
            ? await hydrateDraftSections(draft, { fullRows: true })
            : [{
                id: "legacy",
                include: true,
                status: "ready",
                entityType: "sales_ledger",
                entityConfidence: "medium",
                rows: draft.rows || [],
                packageMap: draft.packageMap || [],
                branchMap: draft.branchMap || [],
            }];

        sections = applyRoleEntityGates(sections, req.user.role);

        const included = sections.filter(
            (s) => s.include !== false && s.status !== "excluded" && s.entityType !== "unknown"
        );
        if (!included.length) {
            return res.status(400).json({ message: "No sections selected to import" });
        }

        for (const section of included) {
            if (!roleCanUseEntity(req.user.role, section.entityType)) {
                return res.status(403).json({
                    message: `Your role cannot import ${section.entityType} tables`,
                    sectionId: section.id,
                });
            }
        }

        // The general assignee only covers rows the sheet gives no (matched) sales rep.
        const needsAssignee = rowsWithoutSalesRep(included) > 0;
        if (needsAssignee && !draft.assigneeUserId) {
            return res.status(400).json({
                message: "Pick a sales assignee before confirming this import",
            });
        }

        for (const section of included) {
            if (section.entityConfidence === "low" && !req.body?.acceptLowConfidenceSections) {
                return res.status(400).json({
                    message: `Section "${section.sheetName}" has low entity confidence. Confirm the entity type or exclude it.`,
                    sectionId: section.id,
                });
            }
            const blockedRows = (section.rows || []).filter(
                (r) => r.include !== false && (r.status === "needs_review" || r.status === "error")
            );
            if (blockedRows.length) {
                return res.status(400).json({
                    message: `${blockedRows.length} row(s) in "${section.sheetName}" still need review`,
                    sectionId: section.id,
                    needsReview: blockedRows.length,
                });
            }
            const riskyColumns = (section.columns || []).filter(
                (c) => c.role !== "ignore" && !c.excluded && c.confidence === "low"
            );
            if (riskyColumns.length && !req.body?.acceptLowConfidenceColumns) {
                return res.status(400).json({
                    message: `Low-confidence columns are still mapped in "${section.sheetName}".`,
                    sectionId: section.id,
                    columns: riskyColumns.map((c) => ({ index: c.index, role: c.role })),
                });
            }

            if (section.entityType === "sales_ledger" || section.entityType === "contracts") {
                const packageByKey = new Map((section.packageMap || []).map((p) => [p.key, p]));
                for (const row of (section.rows || []).filter((r) => r.include !== false)) {
                    if (
                        row.offerKind !== "membership"
                        && row.offerKind !== "session_pack"
                        && row.offerKind !== "deposit"
                    ) continue;
                    let key = row.packageKey;
                    if (!key) {
                        const offer = parseOfferText(row.offerRaw || "", row.amount);
                        offer.kind = row.offerKind;
                        key = packageKeyFromParsed(offer);
                        row.packageKey = key;
                    }
                    if (key && !packageByKey.has(key)) {
                        const offer = row.offer || parseOfferText(row.offerRaw || "", row.amount);
                        packageByKey.set(key, {
                            key,
                            label: suggestPackageName(offer),
                            action: "create",
                            packageId: null,
                            parsed: {
                                kind: row.offerKind,
                                duration: offer.packageDuration,
                                durationMonths: offer.durationMonths,
                                freezeDays: offer.freezeDays,
                                shared: offer.shared,
                                sessionLimit: offer.sessionLimit,
                                ptSessions: offer.ptSessions,
                                price: row.amount != null ? row.amount : offer.amountHint,
                            },
                        });
                    }
                }
                section.packageMap = [...packageByKey.values()];
                await replaceSectionRows(draft._id, section.id, section.rows || []);
            }
        }

        const existing = await MigrationJob.findOne({ status: "processing" }).select("_id").lean();
        if (existing) {
            return res.status(409).json({ message: "Another import is already running for this gym" });
        }
        if (await MigrationJob.exists({ "undo.status": "running" })) {
            return res.status(409).json({ message: "An import is being undone for this gym. Try again when it finishes." });
        }

        const totalRows = included.reduce(
            (n, s) => n + (s.rows || []).filter((r) => r.include !== false && r.status !== "excluded").length,
            0
        );

        draft.sections = sections.map(stripRowsForDraftDoc);
        draft.markModified("sections");

        const job = await MigrationJob.create({
            type: "sales_sheet",
            status: "processing",
            stage: "Validating",
            fileName: draft.fileName,
            draftId: draft._id,
            totalRows,
            processedRows: 0,
            createdBy: req.user._id || req.user.id,
            assigneeUserId: draft.assigneeUserId,
            sectionIndex: 0,
            rowIndex: 0,
            heartbeatAt: new Date(),
            ledgerVersion: 1,
        });

        draft.status = "confirmed";
        draft.jobId = job._id;
        await draft.save();

        startMigrationJob(job._id, draft._id, getTenantId());

        res.status(202).json(presentMigrationJob(job));
    } catch (err) {
        res.status(500).json({ message: err.message });
    }
};

const getMigrationJob = async (req, res) => {
    try {
        const job = await MigrationJob.findById(req.params.jobId);
        if (!job) return res.status(404).json({ message: "Job not found" });
        if (req.user.role === "Sales" && String(job.createdBy) !== String(req.user._id || req.user.id)) {
            return res.status(403).json({ message: "You can only view your own import jobs" });
        }
        res.json(presentMigrationJob(job));
    } catch (err) {
        res.status(500).json({ message: err.message });
    }
};

const listUndoableMigrationJobs = async (req, res) => {
    try {
        const imports = await listUndoableImports(req.user._id || req.user.id);
        res.json({ imports });
    } catch (err) {
        res.status(500).json({ message: err.message });
    }
};

const undoMigrationJob = async (req, res) => {
    try {
        const result = await undoImport(req.params.jobId, req.user._id || req.user.id);
        res.json(result);
    } catch (err) {
        const status = Number(err.statusCode) || 500;
        if (status >= 500) return res.status(500).json({ message: err.message || "Undo failed" });
        res.status(status).json({ message: err.message, ...(err.conflicts ? { conflicts: err.conflicts } : {}) });
    }
};

const listAssigneeOptions = async (req, res) => {
    try {
        const coaches = await User.find({
            role: { $in: ["Coach", "Head Coach"] },
            isBlocked: { $ne: true },
        })
            .select("name role email")
            .sort({ name: 1 })
            .lean();
        const coachOptions = coaches.map((u) => ({
            _id: String(u._id),
            name: u.name,
            role: u.role,
            email: u.email,
        }));

        if (req.user.role === "Sales") {
            return res.json({
                locked: true,
                assignees: [{
                    _id: String(req.user._id || req.user.id),
                    name: req.user.name,
                    role: req.user.role,
                }],
                coaches: coachOptions,
            });
        }
        const users = await User.find({
            role: { $in: ["Sales", "Sales Manager", "Owner", "General Manager"] },
            isBlocked: { $ne: true },
        })
            .select("name role email")
            .sort({ name: 1 })
            .lean();
        res.json({
            locked: false,
            assignees: users.map((u) => ({
                _id: String(u._id),
                name: u.name,
                role: u.role,
                email: u.email,
            })),
            coaches: coachOptions,
        });
    } catch (err) {
        res.status(500).json({ message: err.message });
    }
};

module.exports = {
    IMPORT_ROLES,
    analyzeMigration,
    analyzeMultiMigration,
    downloadMigrationTemplate,
    getMigrationDraft,
    patchMigrationDraft,
    confirmMigrationDraft,
    getMigrationJob,
    listUndoableMigrationJobs,
    undoMigrationJob,
    listAssigneeOptions,
    presentDraft,
};
