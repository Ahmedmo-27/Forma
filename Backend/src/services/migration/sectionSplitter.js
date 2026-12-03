const { detectHeaderRow, countHeaderish, trimMatrix } = require("./sheetReader");

function isEmptyRow(row) {
    return !row || row.every((v) => v == null || v === "");
}

/**
 * Split a sheet matrix into stacked table blocks (empty-row gaps or mid-sheet headers).
 * Returns blocks with absolute row indexes into the original matrix (0-based).
 */
function splitSheetIntoBlocks(matrix) {
    if (!matrix?.length) return [];

    const blocks = [];
    let start = 0;

    const flush = (endExclusive) => {
        if (endExclusive <= start) return;
        const slice = matrix.slice(start, endExclusive);
        const nonEmpty = slice.filter((r) => !isEmptyRow(r));
        if (nonEmpty.length < 2 && !(nonEmpty.length === 1 && countHeaderish(nonEmpty[0]) < 2)) {
            // Keep single-row data blocks that look like data (headerless sales logs can be short)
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

    for (let i = 0; i < matrix.length; i += 1) {
        if (isEmptyRow(matrix[i])) {
            // gap: flush previous
            let j = i;
            while (j < matrix.length && isEmptyRow(matrix[j])) j += 1;
            flush(i);
            start = j;
            i = j - 1;
            continue;
        }

        // Mid-sheet new header: current row looks like headers, and we already have data above in this block
        if (i > start) {
            const headerish = countHeaderish(matrix[i]);
            const prevBlockHasData = matrix.slice(start, i).some((r, idx) => {
                if (isEmptyRow(r)) return false;
                // skip the block's own header at start
                if (idx === 0 && countHeaderish(r) >= 2) return false;
                return true;
            });
            if (headerish >= 2 && prevBlockHasData) {
                flush(i);
            }
        }
    }
    flush(matrix.length);

    // Drop tiny junk: fewer than 2 non-empty rows unless it's clearly a mini table with header+1
    return blocks.filter((b) => {
        const rows = b.matrix.filter((r) => !isEmptyRow(r));
        return rows.length >= 2 || (rows.length === 1 && countHeaderish(rows[0]) < 2);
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

/**
 * Expand workbook sheets into candidate table sections (before entity classification).
 */
function splitWorkbookSections(sheets) {
    const sections = [];
    for (const sheet of sheets || []) {
        const blocks = splitSheetIntoBlocks(sheet.matrix || []);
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
};
