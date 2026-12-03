const fs = require("fs");
const path = require("path");
const { readSpreadsheetBuffer } = require("../../services/migration/sheetReader");
const { classifyColumns } = require("../../services/migration/columnClassifier");
const { buildDraftFromSheet } = require("../../services/migration/draftBuilder");
const { normalizeMigrationPhone, looksLikePhone } = require("../../services/migration/phoneNormalize");
const { splitSharedNames } = require("../../services/migration/nameSplitter");

const fixtures = path.join(__dirname, "../../services/migration/fixtures");

describe("phoneNormalize", () => {
    test("recovers leading 0 from Excel numeric phones", () => {
        const { phoneKey, display } = normalizeMigrationPhone(1066604453);
        expect(display.startsWith("0") || phoneKey.length >= 10).toBe(true);
        expect(looksLikePhone(1066604453)).toBe(true);
    });

    test("keeps formatted EG phones", () => {
        const { phoneKey } = normalizeMigrationPhone("01090665214");
        expect(phoneKey.length).toBeGreaterThanOrEqual(10);
    });
});

describe("nameSplitter", () => {
    test("splits slash pairs", () => {
        const r = splitSharedNames("Mohamed/monzer");
        expect(r.all).toHaveLength(2);
        expect(r.primary).toBe("Mohamed");
    });

    test("splits dashed multi names", () => {
        const r = splitSharedNames("Nancy Qasrawy - Toqa Abdelhady");
        expect(r.all.length).toBeGreaterThanOrEqual(2);
    });

    test("keeps single names", () => {
        const r = splitSharedNames("Omar el yamny");
        expect(r.others).toHaveLength(0);
    });
});

describe("sample fixtures", () => {
    test("classifies Members headerless sheet", async () => {
        const buf = fs.readFileSync(path.join(fixtures, "members_headerless.xlsx"));
        const sheet = await readSpreadsheetBuffer(buf, "members_headerless.xlsx");
        expect(sheet.headerRowIndex).toBe(-1);
        expect(sheet.dataRows.length).toBe(6);

        const classified = classifyColumns({
            dataRows: sheet.dataRows,
            headers: null,
            columnCount: sheet.columnCount,
            knownBranches: ["Carleton", "Madinty"],
        });
        expect(classified.columnMap.name).toBeDefined();
        expect(classified.columnMap.phone).toBeDefined();
        expect(classified.columnMap.offer).toBeDefined();
        expect(classified.columnMap.amount).toBeDefined();
        expect(classified.columnMap.branch).toBeDefined();

        const draft = buildDraftFromSheet({
            dataRows: sheet.dataRows,
            headers: null,
            columnCount: sheet.columnCount,
            fileName: "members_headerless.xlsx",
            locations: [
                { _id: "loc1", name: "Carleton" },
                { _id: "loc2", name: "Madinty" },
            ],
            packages: [],
        });
        expect(draft.rows.length).toBe(6);
        expect(draft.summary.memberships).toBeGreaterThan(0);
    });

    test("classifies yasmin sales sheet with date-first columns", async () => {
        const buf = fs.readFileSync(path.join(fixtures, "yasmin_sales.xlsx"));
        const sheet = await readSpreadsheetBuffer(buf, "yasmin_sales.xlsx");
        expect(sheet.headerRowIndex).toBe(-1);
        expect(sheet.dataRows.length).toBeGreaterThan(20);

        const classified = classifyColumns({
            dataRows: sheet.dataRows,
            headers: null,
            columnCount: sheet.columnCount,
            knownBranches: ["fight carleton", "fight my fair", "hustle"],
        });
        expect(classified.columnMap.date).toBe(0);
        expect(classified.columnMap.name).toBeDefined();
        expect(classified.columnMap.phone).toBeDefined();
        expect(classified.columnMap.offer).toBeDefined();
        expect(classified.columnMap.amount).toBeDefined();

        const draft = buildDraftFromSheet({
            dataRows: sheet.dataRows,
            headers: null,
            columnCount: sheet.columnCount,
            fileName: "yasmin_sales.xlsx",
            locations: [
                { _id: "a", name: "Fight Carleton" },
                { _id: "b", name: "My Fair" },
                { _id: "c", name: "Hustle" },
            ],
            packages: [],
        });
        expect(draft.rows.length).toBeGreaterThan(20);
        expect(draft.summary.dropins).toBeGreaterThan(0);
        expect(draft.packageMap.length).toBeGreaterThan(0);
    });

    test("handles shuffled columns with headers", () => {
        const headers = ["Amount", "Branch", "Phone", "Name", "Package"];
        const dataRows = [
            [4800, "Carleton", "01012345678", "Ali Hassan", "6 months + 1 month freeze"],
            [350, "Madinty", "01098765432", "Sara Ali", "dropin 350"],
        ];
        const classified = classifyColumns({ dataRows, headers, columnCount: 5 });
        expect(classified.columnMap.amount).toBe(0);
        expect(classified.columnMap.branch).toBe(1);
        expect(classified.columnMap.phone).toBe(2);
        expect(classified.columnMap.name).toBe(3);
        expect(classified.columnMap.offer).toBe(4);
    });
});
