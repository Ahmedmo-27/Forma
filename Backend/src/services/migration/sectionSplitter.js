const { detectHeaderRow, looksLikeHeaderRow, trimMatrix } = require("./sheetReader");
const { looksLikePhone } = require("./phoneNormalize");

function isEmptyRow(row) {
    return !row || row.every((v) => v == null || v === "");
}

function looksLikeMoney(value) {
    if (value == null || value === "") return false;
    if (typeof value === "number" && Number.isFinite(value)) return true;
    const s = String(value).trim();
    return /^(EGP|LE|USD|\$|£)?\s*-?\d{1,3}([,.]\d{3})*([.,]\d+)?\s*(EGP|LE|USD|\$|£)?$/i.test(s)
        || /^-?\d+(\.\d+)?$/.test(s);
}

function looksLikeDate(value) {
    if (value instanceof Date && !Number.isNaN(value.getTime())) return true;
    if (typeof value === "number" && value > 20000 && value < 60000) return true; // excel serial-ish
    const s = String(value ?? "").trim();
    if (!s) return false;
    return /^\d{1,4}[/-]\d{1,2}[/-]\d{1,4}/.test(s)
        || /^\d{1,2}\s+[A-Za-z]{3,}/.test(s);
}

function looksLikeLongText(value) {
    const s = String(value ?? "").trim();
    return s.length >= 24 || /\s/.test(s) && s.length >= 12;
}

/**
 * Compact row signature for detecting abutting headerless tables.
 * [phones, money, dates, longText, empty, filled]
 */
function rowSignature(row) {
    const cells = Array.isArray(row) ? row : [];
    let phones = 0;
    let money = 0;
    let dates = 0;
    let longText = 0;
    let empty = 0;
    let filled = 0;
    for (const cell of cells) {
        if (cell == null || cell === "") {
            empty += 1;
            continue;
        }
        filled += 1;
        if (looksLikePhone(cell)) phones += 1;
        else if (looksLikeDate(cell)) dates += 1;
        else if (looksLikeMoney(cell)) money += 1;
        else if (looksLikeLongText(cell)) longText += 1;
    }
    return [phones, money, dates, longText, empty, filled];
}

function signatureDistance(a, b) {
    if (!a || !b) return 0;
    let d = 0;
    for (let i = 0; i < a.length; i += 1) d += Math.abs((a[i] || 0) - (b[i] || 0));
    return d;
}

function averageSignature(sigs) {
    if (!sigs.length) return null;
    const acc = sigs[0].map(() => 0);
    for (const s of sigs) {
        for (let i = 0; i < acc.length; i += 1) acc[i] += s[i] || 0;
    }
    return acc.map((v) => v / sigs.length);
}

/**
 * Split a sheet matrix into stacked table blocks (empty-row gaps, mid-sheet headers,
 * or abrupt row-signature changes for abutting headerless tables).
 */
function splitSheetIntoBlocks(matrix) {
    if (!matrix?.length) return [];

    const blocks = [];
    let start = 0;
    const SIGNATURE_STREAK = 2;
    const SIGNATURE_THRESHOLD = 3;

    const flush = (endExclusive) => {
        if (endExclusive <= start) return;
        const slice = matrix.slice(start, endExclusive);
        const nonEmpty = slice.filter((r) => !isEmptyRow(r));
        if (nonEmpty.length < 2 && !(nonEmpty.length === 1 && !looksLikeHeaderRow(nonEmpty[0]))) {
            if (nonEmpty.length < 1) {
                start = endExclusive;
                return;
            }
        }
        if (nonEmpty.length < 1) {
            start = endExclusive;
            return;
        }
        blocks.push({
            startRow: start,
            endRow: endExclusive - 1,
            matrix: trimMatrix(slice),
        });
        start = endExclusive;
    };

    let streak = 0;

    for (let i = 0; i < matrix.length; i += 1) {
        if (isEmptyRow(matrix[i])) {
            let j = i;
            while (j < matrix.length && isEmptyRow(matrix[j])) j += 1;
            flush(i);
            start = j;
            i = j - 1;
            streak = 0;
            continue;
        }

        if (i > start) {
            const isHeader = looksLikeHeaderRow(matrix[i]);
            const prevBlockHasData = matrix.slice(start, i).some((r, idx) => {
                if (isEmptyRow(r)) return false;
                if (idx === 0 && looksLikeHeaderRow(r)) return false;
                return true;
            });
            if (isHeader && prevBlockHasData) {
                flush(i);
                streak = 0;
                continue;
            }

            // Signature flip for headerless abutting tables
            const priorRows = matrix.slice(start, i - streak).filter((r) => !isEmptyRow(r));
            if (priorRows.length >= 3) {
                const mode = averageSignature(priorRows.slice(0, Math.min(8, priorRows.length)).map(rowSignature));
                const dist = signatureDistance(mode, rowSignature(matrix[i]));
                if (dist >= SIGNATURE_THRESHOLD) {
                    streak += 1;
                    if (streak >= SIGNATURE_STREAK && prevBlockHasData) {
                        flush(i - streak + 1);
                        streak = 0;
                        continue;
                    }
                } else {
                    streak = 0;
                }
            }
        }
    }
    flush(matrix.length);

    return blocks.filter((b) => {
        const rows = b.matrix.filter((r) => !isEmptyRow(r));
        return rows.length >= 2 || (rows.length === 1 && !looksLikeHeaderRow(rows[0]));
    });
}

function prepareBlock(block) {
    const { headerRowIndex, headers, dataStart } = detectHeaderRow(block.matrix);
    const dataRows = block.matrix.slice(dataStart);
    return {
        ...block,
        headerRowIndex,
        headers,
        dataRows,
        columnCount: block.matrix.reduce((m, r) => Math.max(m, r.length), 0),
    };
}

function splitWorkbookSections(sheets, { allowStackedSplit = true } = {}) {
    const sections = [];
    for (const sheet of sheets || []) {
        const cleaned = trimMatrix(sheet.matrix || []);
        const blocks = allowStackedSplit
            ? splitSheetIntoBlocks(cleaned)
            : (cleaned.length ? [{ startRow: 0, endRow: cleaned.length - 1, matrix: cleaned }] : []);
        const multi = blocks.length > 1;
        blocks.forEach((block, blockIndex) => {
            const prepared = prepareBlock(block);
            if (!prepared.dataRows.length && !prepared.headers) return;
            sections.push({
                sheetName: sheet.name,
                sheetIndex: sheet.index,
                blockIndex,
                startRow: block.startRow + 1,
                endRow: block.endRow + 1,
                detection: multi ? "stacked_table" : "worksheet",
                headers: prepared.headers,
                dataRows: prepared.dataRows.length ? prepared.dataRows : prepared.matrix,
                columnCount: prepared.columnCount,
                matrix: prepared.matrix,
            });
        });
    }
    return sections;
}

module.exports = {
    splitSheetIntoBlocks,
    splitWorkbookSections,
    prepareBlock,
    isEmptyRow,
    rowSignature,
    signatureDistance,
};
