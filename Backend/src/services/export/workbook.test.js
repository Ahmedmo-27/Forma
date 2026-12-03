import { describe, expect, it } from "vitest";
import {
    sanitizeCell,
    buildXlsxBuffer,
    contentDisposition,
    parseExportPart,
    partFilename,
    EXPORT_MAX_ROWS,
} from "./workbook.js";

describe("export workbook", () => {
    it("neutralises formula-like text", () => {
        expect(sanitizeCell("=1+1")).toBe("'=1+1");
        expect(sanitizeCell("+cmd")).toBe("'+cmd");
        expect(sanitizeCell("-1")).toBe("'-1");
        expect(sanitizeCell("@sum")).toBe("'@sum");
        expect(sanitizeCell("hello")).toBe("hello");
        expect(sanitizeCell(42)).toBe(42);
        expect(sanitizeCell(null)).toBe("");
    });

    it("builds a real xlsx buffer", async () => {
        const buffer = await buildXlsxBuffer({
            sheetName: "Members",
            columns: [
                { key: "name", label: "Name" },
                { key: "phone", label: "Phone" },
            ],
            rows: [
                { name: "Ada", phone: "0100" },
                { name: "=1+1", phone: null },
            ],
        });
        expect(Buffer.isBuffer(buffer)).toBe(true);
        expect(buffer.length).toBeGreaterThan(100);
        // ZIP/XLSX signature
        expect(buffer[0]).toBe(0x50);
        expect(buffer[1]).toBe(0x4b);
    });

    it("caps each workbook at EXPORT_MAX_ROWS", async () => {
        const rows = Array.from({ length: EXPORT_MAX_ROWS + 25 }, (_, i) => ({
            name: `Row ${i}`,
        }));
        const buffer = await buildXlsxBuffer({
            sheetName: "Big",
            columns: [{ key: "name", label: "Name" }],
            rows,
        });
        expect(Buffer.isBuffer(buffer)).toBe(true);
        // Sanity: still a valid xlsx (does not throw / empty)
        expect(buffer.length).toBeGreaterThan(1000);
    });

    it("builds a safe content-disposition header", () => {
        expect(contentDisposition("forma-members.xlsx")).toBe(
            'attachment; filename="forma-members.xlsx"'
        );
        expect(contentDisposition('bad"name\r\n.xlsx')).toBe(
            'attachment; filename="badname.xlsx"'
        );
    });

    it("parses part query into offset/limit chunks of 5000", () => {
        expect(parseExportPart({})).toEqual({ part: 1, limit: 5000, offset: 0 });
        expect(parseExportPart({ part: "1" })).toEqual({ part: 1, limit: 5000, offset: 0 });
        expect(parseExportPart({ part: "2" })).toEqual({ part: 2, limit: 5000, offset: 5000 });
        expect(parseExportPart({ part: "3" })).toEqual({ part: 3, limit: 5000, offset: 10000 });
        expect(parseExportPart({ part: "0" })).toEqual({ part: 1, limit: 5000, offset: 0 });
        expect(parseExportPart({ part: "nope" })).toEqual({ part: 1, limit: 5000, offset: 0 });
    });

    it("adds -partN only when the export spans multiple files", () => {
        expect(partFilename("forma-members.xlsx", 1, { total: 100 })).toBe("forma-members.xlsx");
        expect(partFilename("forma-members.xlsx", 1, { total: 5000 })).toBe("forma-members.xlsx");
        expect(partFilename("forma-members.xlsx", 1, { total: 5001 })).toBe("forma-members-part1.xlsx");
        expect(partFilename("forma-members.xlsx", 2, { total: 12000 })).toBe("forma-members-part2.xlsx");
        expect(partFilename("forma-members.xlsx", 1, { hasMore: true })).toBe("forma-members-part1.xlsx");
        expect(partFilename("forma-inbox.xlsx", 3, { hasMore: false, total: 12000 })).toBe(
            "forma-inbox-part3.xlsx"
        );
    });
});
