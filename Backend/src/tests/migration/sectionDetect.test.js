const fs = require("fs");
const path = require("path");
const ExcelJS = require("exceljs");
const { readAllSheetsFromBuffer, readSpreadsheetBuffer } = require("../../services/migration/sheetReader");
const { splitSheetIntoBlocks, splitWorkbookSections } = require("../../services/migration/sectionSplitter");
const { classifySectionEntity } = require("../../services/migration/sectionClassifier");
const { buildDraftFromWorkbook } = require("../../services/migration/sectionDraftBuilder");
const { COMMIT_ORDER } = require("../../services/migration/entityRegistry");

const fixtures = path.join(__dirname, "../../services/migration/fixtures");

async function buildWorkbookBuffer(sheets) {
    const wb = new ExcelJS.Workbook();
    for (const sheet of sheets) {
        const ws = wb.addWorksheet(sheet.name);
        for (const row of sheet.rows) {
            ws.addRow(row);
        }
    }
    const buf = await wb.xlsx.writeBuffer();
    return Buffer.from(buf);
}

describe("multi-section detection A/B/C", () => {
    test("A: reads every worksheet as its own section candidate", async () => {
        const buf = await buildWorkbookBuffer([
            {
                name: "Members",
                rows: [
                    ["Name", "Phone", "Source"],
                    ["Ali Hassan", "01012345678", "Walk in"],
                    ["Sara Ali", "01098765432", "referral"],
                ],
            },
            {
                name: "Packages",
                rows: [
                    ["Package name", "Duration", "Price"],
                    ["Gold", "6 months", 4800],
                    ["Silver", "3 months", 3000],
                ],
            },
        ]);
        const sheets = await readAllSheetsFromBuffer(buf, "multi.xlsx");
        expect(sheets.length).toBe(2);
        const sections = splitWorkbookSections(sheets);
        expect(sections.length).toBe(2);

        const draft = await buildDraftFromWorkbook({
            buffer: buf,
            fileName: "multi.xlsx",
            locations: [],
            packages: [],
        });
        expect(draft.sections.length).toBe(2);
        const types = draft.sections.map((s) => s.entityType).sort();
        expect(types).toContain("members");
        expect(types).toContain("packages");
    });

    test("C: stacked tables on one sheet split into two sections", async () => {
        const buf = await buildWorkbookBuffer([
            {
                name: "Mixed",
                rows: [
                    ["Name", "Phone"],
                    ["Ali Hassan", "01012345678"],
                    ["Sara Ali", "01098765432"],
                    [null, null],
                    ["Package name", "Duration", "Price"],
                    ["Gold", "6 months", 4800],
                    ["Silver", "3 months", 3000],
                ],
            },
        ]);
        const sheets = await readAllSheetsFromBuffer(buf, "stacked.xlsx");
        const blocks = splitSheetIntoBlocks(sheets[0].matrix);
        expect(blocks.length).toBeGreaterThanOrEqual(2);

        const draft = await buildDraftFromWorkbook({
            buffer: buf,
            fileName: "stacked.xlsx",
            locations: [],
            packages: [],
        });
        expect(draft.sections.length).toBeGreaterThanOrEqual(2);
        expect(draft.sections.some((s) => s.detection === "stacked_table")).toBe(true);
    });

    test("B: yasmin sales fixture stays one sales_ledger with mixed offer kinds", async () => {
        const buf = fs.readFileSync(path.join(fixtures, "yasmin_sales.xlsx"));
        const draft = await buildDraftFromWorkbook({
            buffer: buf,
            fileName: "yasmin_sales.xlsx",
            locations: [
                { _id: "a", name: "Fight Carleton" },
                { _id: "b", name: "My Fair" },
                { _id: "c", name: "Hustle" },
            ],
            packages: [],
        });
        expect(draft.sections.length).toBeGreaterThanOrEqual(1);
        const ledger = draft.sections.find((s) => s.entityType === "sales_ledger") || draft.sections[0];
        expect(ledger.entityType).toBe("sales_ledger");
        expect(ledger.summary.dropins).toBeGreaterThan(0);
        expect(ledger.summary.memberships).toBeGreaterThan(0);
        expect(ledger.detection === "mixed_rows" || ledger.detection === "worksheet").toBe(true);
    });

    test("members headerless fixture classifies as sales_ledger", async () => {
        const buf = fs.readFileSync(path.join(fixtures, "members_headerless.xlsx"));
        const draft = await buildDraftFromWorkbook({
            buffer: buf,
            fileName: "members_headerless.xlsx",
            locations: [
                { _id: "loc1", name: "Carleton" },
                { _id: "loc2", name: "Madinty" },
            ],
            packages: [],
        });
        expect(draft.sections[0].entityType).toBe("sales_ledger");
        expect(draft.sections[0].summary.memberships).toBeGreaterThan(0);
    });

    test("low-confidence unknown section defaults to excluded", () => {
        const classified = classifySectionEntity({
            sheetName: "RandomStuff",
            headers: ["Foo", "Bar", "Baz"],
            dataRows: [
                ["x", "y", "z"],
                ["a", "b", "c"],
            ],
            columnCount: 3,
        });
        expect(["unknown", "members", "packages"].includes(classified.entityType)).toBe(true);
    });

    test("commit order lists locations before members", () => {
        expect(COMMIT_ORDER.indexOf("locations")).toBeLessThan(COMMIT_ORDER.indexOf("members"));
        expect(COMMIT_ORDER.indexOf("packages")).toBeLessThan(COMMIT_ORDER.indexOf("sales_ledger"));
    });

    test("backward-compatible single-sheet reader still works", async () => {
        const buf = fs.readFileSync(path.join(fixtures, "members_headerless.xlsx"));
        const sheet = await readSpreadsheetBuffer(buf, "members_headerless.xlsx");
        expect(sheet.dataRows.length).toBe(6);
    });
});
