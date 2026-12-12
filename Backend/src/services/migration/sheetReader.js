const path = require("path");
const { parse } = require("csv-parse/sync");
const ExcelJS = require("exceljs");
const { headerScore, normalizeHeader } = require("./columnClassifier");
const { HEADER_ALIASES } = require("./columnClassifier");

const MAX_ROWS = 100000;
const MAX_COLS = 40;

function cellToRaw(value) {
    if (value == null || value === "") return null;
    if (value instanceof Date) return value;
    if (typeof value === "object") {
        if (value.result != null) return cellToRaw(value.result);
        if (value.text != null) return String(value.text);
        if (Array.isArray(value.richText)) {
            return value.richText.map((p) => p.text || "").join("");
        }
        if (value.sharedFormula != null || value.formula != null) {
            return value.result != null ? cellToRaw(value.result) : null;
        }
    }
    if (typeof value === "number") return value;
    if (typeof value === "boolean") return value;
    const text = String(value).trim();
    return text === "" ? null : text;
}

function trimMatrixKeepEmpty(matrix) {
    if (!matrix.length) return [];
    let maxCol = 0;
    for (const row of matrix) {
        for (let c = row.length - 1; c >= 0; c -= 1) {
            if (row[c] != null && row[c] !== "") {
                maxCol = Math.max(maxCol, c + 1);
                break;
            }
        }
    }
    return matrix.map((row) => {
        const slice = row.slice(0, Math.max(maxCol, 1));
        while (slice.length < maxCol) slice.push(null);
        return slice;
    });
}

function trimMatrix(matrix) {
    return trimMatrixKeepEmpty(matrix).filter((row) => row.some((v) => v != null && v !== ""));
}

function tokensOf(text) {
    return String(text).split(/[\s/|,.:;()[\]-]+/).filter(Boolean);
}

/** Alias appears in the cell as whole word(s), e.g. "member name" ⊃ "name", but not "ismail" ⊃ "mail". */
function containsAliasWords(cellTokens, alias) {
    const aliasTokens = tokensOf(alias.toLowerCase());
    if (!aliasTokens.length || aliasTokens.length > cellTokens.length) return false;
    for (let i = 0; i + aliasTokens.length <= cellTokens.length; i += 1) {
        if (aliasTokens.every((t, j) => cellTokens[i + j] === t)) return true;
    }
    return false;
}

function looksLikeHeaderCell(value) {
    if (value == null || value instanceof Date || typeof value === "number") return false;
    const s = String(value).trim();
    if (!s || s.length > 40) return false;
    const h = normalizeHeader(s);
    const cellTokens = tokensOf(h);
    for (const aliases of Object.values(HEADER_ALIASES)) {
        for (const alias of aliases) {
            if (containsAliasWords(cellTokens, alias)) return true;
        }
    }
    return /^(name|phone|mobile|number|date|amount|price|paid|branch|location|offer|package|sales|email|role|sku|receipt)\b/i.test(s)
        || /^(اسم|رقم|تاريخ|المبلغ|فرع|باقة|مندوب)/.test(s);
}

function countHeaderish(row) {
    return (row || []).filter((v) => looksLikeHeaderCell(v)).length;
}

/** Cells a real header row never holds: dates, numbers, phone-length digit runs. */
function isHardDataCell(v) {
    if (v instanceof Date) return true;
    if (typeof v === "number") return true;
    return /\d{8,}/.test(String(v ?? "").replace(/\D/g, ""));
}

/**
 * True when a row reads as a table header. A member/sales row always carries a phone,
 * date or amount, so any hard data cell rules the row out — names like "Ismail" or
 * offers like "3 Months" must never turn a data row into a header (and drop it).
 */
function looksLikeHeaderRow(row) {
    const cells = row || [];
    if (cells.some(isHardDataCell)) return false;
    const headerish = countHeaderish(cells);
    const softData = cells.filter((v) => /\b(month|dropin|freeze|session)\b/i.test(String(v ?? ""))).length;
    return headerish >= 2 && headerish > softData;
}

function detectHeaderRow(matrix) {
    if (!matrix.length) return { headerRowIndex: -1, headers: null, dataStart: 0 };

    const first = matrix[0];

    if (looksLikeHeaderRow(first)) {
        const headers = first.map((v, i) => {
            const label = v == null ? "" : String(v).trim();
            return label || `column_${i + 1}`;
        });
        return { headerRowIndex: 0, headers, dataStart: 1 };
    }

    return { headerRowIndex: -1, headers: null, dataStart: 0 };
}

function matrixFromWorksheet(sheet) {
    const dense = [];
    const maxRow = Math.min(sheet.actualRowCount || sheet.rowCount || 0, MAX_ROWS + 5);
    const maxCol = Math.min(sheet.actualColumnCount || sheet.columnCount || MAX_COLS, MAX_COLS);
    if (!maxRow) return [];

    for (let r = 1; r <= maxRow; r += 1) {
        const row = sheet.getRow(r);
        const values = [];
        let any = false;
        for (let c = 1; c <= maxCol; c += 1) {
            const v = cellToRaw(row.getCell(c).value);
            if (v != null && v !== "") any = true;
            values.push(v);
        }
        // Keep empty rows for stacked-table splitting
        if (any || dense.length) dense.push(values);
    }
    // Trim trailing empties
    while (dense.length && dense[dense.length - 1].every((v) => v == null || v === "")) {
        dense.pop();
    }
    return trimMatrixKeepEmpty(dense);
}

async function readAllSheetsFromBuffer(buffer, originalName = "") {
    const ext = path.extname(String(originalName || "")).toLowerCase();
    const isZip = buffer[0] === 0x50 && buffer[1] === 0x4b;

    if (ext === ".csv" || ext === ".txt" || (!isZip && ext !== ".xlsx" && ext !== ".xls")) {
        const matrix = readCsvBuffer(buffer);
        return [{ name: "Sheet1", index: 0, matrix }];
    }

    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer);
    const sheets = [];
    workbook.eachSheet((sheet, id) => {
        const matrix = matrixFromWorksheet(sheet);
        if (!matrix.length) return;
        sheets.push({
            name: sheet.name || `Sheet${id}`,
            index: sheets.length,
            matrix,
        });
    });
    return sheets;
}

function readCsvBuffer(buffer) {
    const text = buffer.toString("utf8");
    const records = parse(text, {
        columns: false,
        skip_empty_lines: false,
        relax_column_count: true,
        bom: true,
        trim: true,
    });
    const matrix = records.slice(0, MAX_ROWS).map((row) => {
        const arr = Array.isArray(row) ? row : Object.values(row);
        return arr.slice(0, MAX_COLS).map((v) => cellToRaw(v));
    });
    return trimMatrixKeepEmpty(matrix);
}

/** Backward-compatible single-sheet read (first sheet only). */
async function readSpreadsheetBuffer(buffer, originalName = "") {
    const sheets = await readAllSheetsFromBuffer(buffer, originalName);
    if (!sheets.length || !sheets[0].matrix.length) {
        const error = new Error("Spreadsheet is empty");
        error.statusCode = 400;
        throw error;
    }
    const matrix = trimMatrix(sheets[0].matrix);
    if (!matrix.length) {
        const error = new Error("Spreadsheet is empty");
        error.statusCode = 400;
        throw error;
    }
    if (matrix.length > MAX_ROWS) {
        const error = new Error(`This sheet has ${matrix.length} rows. The maximum is ${MAX_ROWS}.`);
        error.statusCode = 400;
        throw error;
    }

    const { headerRowIndex, headers, dataStart } = detectHeaderRow(matrix);
    const dataRows = matrix.slice(dataStart);
    return {
        matrix,
        headers,
        headerRowIndex,
        dataRows,
        columnCount: matrix.reduce((m, r) => Math.max(m, r.length), 0),
        sheets,
    };
}

module.exports = {
    MAX_ROWS,
    readSpreadsheetBuffer,
    readAllSheetsFromBuffer,
    detectHeaderRow,
    looksLikeHeaderRow,
    looksLikeHeaderCell,
    countHeaderish,
    cellToRaw,
    trimMatrix,
    trimMatrixKeepEmpty,
};
