const MigrationDraftRows = require("../../models/MigrationDraftRows");
const { ROW_CHUNK_SIZE } = require("../../models/MigrationDraftRows");

async function deleteDraftRows(draftId, sectionId = null) {
    const filter = { draftId };
    if (sectionId) filter.sectionId = sectionId;
    await MigrationDraftRows.deleteMany(filter);
}

async function replaceSectionRows(draftId, sectionId, rows) {
    await deleteDraftRows(draftId, sectionId);
    const list = Array.isArray(rows) ? rows : [];
    if (!list.length) return { chunkCount: 0, totalRows: 0 };

    const docs = [];
    for (let i = 0; i < list.length; i += ROW_CHUNK_SIZE) {
        const chunk = list.slice(i, i + ROW_CHUNK_SIZE);
        docs.push({
            draftId,
            sectionId,
            chunkIndex: Math.floor(i / ROW_CHUNK_SIZE),
            rows: chunk.map((r) => {
                const plain = typeof r.toObject === "function" ? r.toObject() : { ...r };
                // Drop bulky raw cells from persisted parsed rows
                if (plain.raw) delete plain.raw;
                return plain;
            }),
        });
    }
    if (docs.length) await MigrationDraftRows.insertMany(docs);
    return { chunkCount: docs.length, totalRows: list.length };
}

async function replaceAllSectionRows(draftId, sections) {
    await deleteDraftRows(draftId);
    for (const section of sections || []) {
        await replaceSectionRows(draftId, section.id, section.rows || []);
    }
}

async function loadSectionRows(draftId, sectionId) {
    const chunks = await MigrationDraftRows.find({ draftId, sectionId })
        .sort({ chunkIndex: 1 })
        .lean();
    const rows = [];
    for (const chunk of chunks) {
        for (const row of chunk.rows || []) rows.push(row);
    }
    return rows;
}

async function hydrateDraftSections(draft, { fullRows = true, previewLimit = 20 } = {}) {
    const sections = (draft.sections || []).map((s) => (
        typeof s.toObject === "function" ? s.toObject() : { ...s }
    ));

    for (const section of sections) {
        const stored = await loadSectionRows(draft._id, section.id);
        if (stored.length) {
            section.rows = fullRows ? stored : stored.slice(0, previewLimit);
            section.rowsPreview = stored.slice(0, previewLimit);
            section.rowsStored = true;
            if (!section.summary?.totalRows) {
                section.summary = {
                    ...(section.summary || {}),
                    totalRows: stored.length,
                };
            }
        } else if (Array.isArray(section.rows) && section.rows.length) {
            // Legacy drafts that still embed rows
            section.rowsStored = false;
            section.rowsPreview = section.rows.slice(0, previewLimit);
        } else {
            section.rows = section.rows || [];
            section.rowsPreview = [];
            section.rowsStored = false;
        }
    }
    return sections;
}

async function patchStoredSectionRows(draftId, sectionId, rowPatches, patchFn) {
    const rows = await loadSectionRows(draftId, sectionId);
    const sectionLike = { rows, id: sectionId };
    const updated = patchFn(sectionLike, rowPatches);
    await replaceSectionRows(draftId, sectionId, updated.rows || []);
    return updated;
}

module.exports = {
    ROW_CHUNK_SIZE,
    deleteDraftRows,
    replaceSectionRows,
    replaceAllSectionRows,
    loadSectionRows,
    hydrateDraftSections,
    patchStoredSectionRows,
};
