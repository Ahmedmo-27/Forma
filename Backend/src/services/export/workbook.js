const ExcelJS = require("exceljs");

const EXPORT_MAX_ROWS = 5000;

/** Neutralise spreadsheet formula injection in text cells. */
function sanitizeCell(value) {
    if (value == null || value === "") return "";
    if (typeof value === "number") return Number.isFinite(value) ? value : "";
    if (value instanceof Date) return value;
    if (typeof value === "boolean") return value ? "Yes" : "No";
    const text = String(value);
    return /^[=+\-@]/.test(text) ? `'${text}` : text;
}

/**
 * Build a single-sheet .xlsx buffer.
 * Each file is capped at EXPORT_MAX_ROWS; callers paginate for larger sets.
 * @param {{ sheetName?: string, columns: Array<{ key: string, label: string, width?: number }>, rows: object[] }} opts
 */
async function buildXlsxBuffer({ sheetName = "Export", columns, rows }) {
    const workbook = new ExcelJS.Workbook();
    workbook.creator = "Forma";
    workbook.created = new Date();

    const sheet = workbook.addWorksheet(String(sheetName || "Export").slice(0, 31) || "Export");
    sheet.columns = columns.map((col) => ({
        header: col.label,
        key: col.key,
        width: col.width || 18,
    }));

    const header = sheet.getRow(1);
    header.font = { bold: true };
    header.commit();

    const capped = Array.isArray(rows) ? rows.slice(0, EXPORT_MAX_ROWS) : [];
    for (const row of capped) {
        const values = {};
        for (const col of columns) {
            values[col.key] = sanitizeCell(row?.[col.key]);
        }
        sheet.addRow(values);
    }

    const buffer = await workbook.xlsx.writeBuffer();
    return Buffer.from(buffer);
}

function contentDisposition(filename) {
    const safe = String(filename || "export.xlsx").replace(/["\r\n]/g, "");
    return `attachment; filename="${safe}"`;
}

/**
 * Parse 1-based `part` query into skip/limit for a single export chunk.
 * @param {object} [query]
 * @returns {{ part: number, limit: number, offset: number }}
 */
function parseExportPart(query = {}) {
    const raw = parseInt(query?.part, 10);
    const part = Number.isFinite(raw) && raw > 1 ? Math.floor(raw) : 1;
    return { part, limit: EXPORT_MAX_ROWS, offset: (part - 1) * EXPORT_MAX_ROWS };
}

/**
 * Append `-partN` when the export spans multiple files.
 * Single-part exports keep the base name (e.g. forma-members.xlsx).
 */
function partFilename(baseFilename, part, { total = null, hasMore = false } = {}) {
    const base = String(baseFilename || "export.xlsx");
    const multi =
        hasMore ||
        part > 1 ||
        (Number.isFinite(total) && total > EXPORT_MAX_ROWS);
    if (!multi) return base;
    return base.replace(/\.xlsx$/i, `-part${part}.xlsx`);
}

module.exports = {
    EXPORT_MAX_ROWS,
    sanitizeCell,
    buildXlsxBuffer,
    contentDisposition,
    parseExportPart,
    partFilename,
};
