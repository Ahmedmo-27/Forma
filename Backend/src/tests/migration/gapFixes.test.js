const { namesSoftMatch } = require("../../services/migration/namesSoftMatch");
const { rebuildSection, buildDraftFromWorkbook } = require("../../services/migration/sectionDraftBuilder");
const { splitSheetIntoBlocks, rowSignature, signatureDistance } = require("../../services/migration/sectionSplitter");
const {
    roleCanUseEntity,
    applyRoleEntityGates,
    allowedEntityTypesForRole,
} = require("../../services/migration/roleEntityAllow");
const ExcelJS = require("exceljs");

async function buildWorkbookBuffer(sheets) {
    const wb = new ExcelJS.Workbook();
    for (const sheet of sheets) {
        const ws = wb.addWorksheet(sheet.name);
        for (const row of sheet.rows) ws.addRow(row);
    }
    const buf = await wb.xlsx.writeBuffer();
    return Buffer.from(buf);
}

describe("migration gap fixes", () => {
    describe("namesSoftMatch", () => {
        test("matches identical and contained names", () => {
            expect(namesSoftMatch("Ali Hassan", "ali hassan")).toBe(true);
            expect(namesSoftMatch("Ali Hassan Mohamed", "Ali Hassan")).toBe(true);
        });

        test("rejects clearly different names", () => {
            expect(namesSoftMatch("Ali Hassan", "Sara Ali")).toBe(false);
            expect(namesSoftMatch("John Smith", "Jane Doe")).toBe(false);
        });

        test("allows missing names", () => {
            expect(namesSoftMatch("", "Anyone")).toBe(true);
            expect(namesSoftMatch("Anyone", null)).toBe(true);
        });
    });

    describe("rebuildSection", () => {
        test("rebuilds unknown → packages from sourceRows", async () => {
            const buf = await buildWorkbookBuffer([
                {
                    name: "Catalog",
                    rows: [
                        ["Package name", "Duration", "Price"],
                        ["Gold", "6 months", 4800],
                        ["Silver", "3 months", 3000],
                    ],
                },
            ]);
            const draft = await buildDraftFromWorkbook({
                buffer: buf,
                fileName: "pkgs.xlsx",
                locations: [],
                packages: [],
            });
            const section = draft.sections[0];
            expect(section.sourceRows?.length).toBeGreaterThan(0);

            const forced = {
                ...section,
                entityType: "unknown",
                rows: [{ line: 1, include: false, status: "needs_review", issues: ["Unknown"] }],
            };
            const rebuilt = rebuildSection({
                section: forced,
                entityType: "packages",
                locations: [],
                packages: [],
            });
            expect(rebuilt.entityType).toBe("packages");
            expect(rebuilt.rows.length).toBeGreaterThanOrEqual(2);
            expect(rebuilt.rows.some((r) => /gold|silver/i.test(r.name))).toBe(true);
        });
    });

    describe("signature splitter", () => {
        test("splits abutting headerless tables without blank row", () => {
            // Phone/name sales-like rows then sku/stock product-like rows
            const matrix = [
                ["Ali Hassan", "01012345678", 500],
                ["Sara Ali", "01098765432", 600],
                ["Omar Nabil", "01111111111", 700],
                ["Whey Protein", "SKU-1", 350, 20],
                ["Creatine", "SKU-2", 220, 15],
                ["Shaker", "SKU-3", 80, 40],
            ];
            const blocks = splitSheetIntoBlocks(matrix);
            expect(blocks.length).toBeGreaterThanOrEqual(2);
        });

        test("rowSignature distance is high across dissimilar rows", () => {
            const a = rowSignature(["Ali", "01012345678", 500]);
            const b = rowSignature(["Whey Protein", "SKU-99", "category"]);
            expect(signatureDistance(a, b)).toBeGreaterThanOrEqual(2);
        });
    });

    describe("role entity allow-lists", () => {
        test("Sales cannot import; Owner, GM, and Accountant can", () => {
            expect(roleCanUseEntity("Sales", "staff")).toBe(false);
            expect(roleCanUseEntity("Sales", "locations")).toBe(false);
            expect(roleCanUseEntity("Sales", "sales_ledger")).toBe(false);
            expect(roleCanUseEntity("Accountant", "sales_ledger")).toBe(true);
            expect(allowedEntityTypesForRole("Owner")).toContain("locations");
            expect(allowedEntityTypesForRole("General Manager")).toContain("locations");
            expect(allowedEntityTypesForRole("Accountant")).toContain("locations");
        });

        test("applyRoleEntityGates excludes disallowed sections", () => {
            const gated = applyRoleEntityGates([
                {
                    id: "1",
                    entityType: "staff",
                    include: true,
                    status: "ready",
                    rows: [{ line: 1, include: true, status: "ready", issues: [] }],
                    summary: { totalRows: 1, ready: 1, needsReview: 0, included: 1 },
                },
                {
                    id: "2",
                    entityType: "members",
                    include: true,
                    status: "ready",
                    rows: [{ line: 1, include: true, status: "ready", issues: [] }],
                    summary: { totalRows: 1, ready: 1, needsReview: 0, included: 1 },
                },
            ], "Sales");
            expect(gated[0].include).toBe(false);
            expect(gated[0].status).toBe("excluded");
            expect(gated[1].include).toBe(false);
            expect(gated[1].status).toBe("excluded");
        });
    });

    describe("buildDepositPaymentPlan wiring shape", () => {
        test("deposit plan mode is deposit when partial", () => {
            const { buildDepositPaymentPlan } = require("../../services/billing/memberPaymentPlan");
            const plan = buildDepositPaymentPlan({
                listPrice: 1000,
                amountPaid: 300,
                method: "cash",
                periodDays: 30,
                recordedBy: "user1",
                now: new Date("2024-01-01"),
            });
            expect(plan.mode).toBe("deposit");
            expect(plan.amountPaidTotal).toBe(300);
            expect(plan.balanceDue).toBe(700);
        });
    });

    describe("sourceRows persisted on analyze", () => {
        test("sections include sourceRows and sourceHeaders", async () => {
            const buf = await buildWorkbookBuffer([
                {
                    name: "Members",
                    rows: [
                        ["Name", "Phone"],
                        ["Ali Hassan", "01012345678"],
                    ],
                },
            ]);
            const draft = await buildDraftFromWorkbook({
                buffer: buf,
                fileName: "m.xlsx",
                locations: [],
                packages: [],
            });
            expect(draft.sections[0].sourceRows?.length).toBeGreaterThan(0);
            expect(draft.sections[0].columnCount).toBeGreaterThan(0);
        });
    });
});
