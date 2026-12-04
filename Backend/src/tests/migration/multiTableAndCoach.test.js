const mongoose = require("mongoose");
const ExcelJS = require("exceljs");

const Member = require("../../models/Member");
const Package = require("../../models/Package");
const Location = require("../../models/Location");
const User = require("../../models/User");
const Tenant = require("../../models/Tenant");
const Counter = require("../../models/Counter");
const MigrationDraft = require("../../models/MigrationDraft");
const MigrationJob = require("../../models/MigrationJob");
const MigrationAppliedRow = require("../../models/MigrationAppliedRow");
const MigrationDraftRows = require("../../models/MigrationDraftRows");
const AuditLog = require("../../models/AuditLog");

const passwordSetup = require("../../services/passwordSetupService");
const mailer = require("../../services/mailer");
const { runWithTenant } = require("../../context/tenantContext");

const { classifyColumns } = require("../../services/migration/columnClassifier");
const { resolveCoachUserByLabel } = require("../../services/migration/resolveCoachUserByLabel");
const {
    buildDraftFromWorkbook,
    validateStaffAssigneesForSections,
} = require("../../services/migration/sectionDraftBuilder");
const { buildTemplateWorkbookBuffer } = require("../../services/migration/templateGenerator");
const { runMigrationJob } = require("../../services/migration/commitRunner");

const TENANT_ID = new mongoose.Types.ObjectId().toString();
const OWNER_ID = new mongoose.Types.ObjectId().toString();
const SALES_ID = new mongoose.Types.ObjectId().toString();
const COACH_ID = new mongoose.Types.ObjectId().toString();
const LOC_ID = new mongoose.Types.ObjectId().toString();
const PKG_ID = new mongoose.Types.ObjectId().toString();
const JOB_ID = new mongoose.Types.ObjectId().toString();
const DRAFT_ID = new mongoose.Types.ObjectId().toString();

function chainLean(value) {
    const q = {
        select: () => q,
        populate: () => q,
        sort: () => q,
        lean: async () => value,
        exec: async () => value,
        then: (resolve, reject) => Promise.resolve(value).then(resolve, reject),
    };
    return q;
}

async function makeXlsxBuffer(headers, rows) {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Sheet1");
    ws.addRow(headers);
    for (const r of rows) ws.addRow(r);
    return Buffer.from(await wb.xlsx.writeBuffer());
}

describe("multi-table onboarding, coach resolution, and full commit", () => {
    beforeEach(() => {
        vi.restoreAllMocks();
        vi.spyOn(AuditLog, "create").mockResolvedValue({});
    });

    it("classifies coach headers in English and Arabic", () => {
        const res = classifyColumns({
            headers: ["Name", "Phone", "Assigned Sales", "Assigned Coach"],
            dataRows: [
                ["Omar", "01012345678", "Sara", "Coach Karim"],
                ["Ali", "01098765432", "Mona", "Coach Tarek"],
            ],
        });
        expect(res.columnMap.salesman).toBe(2);
        expect(res.columnMap.coach).toBe(3);

        const arRes = classifyColumns({
            headers: ["الاسم", "الموبايل", "مندوب", "الكوتش"],
            dataRows: [["عمر", "01012345678", "سارة", "كريم"]],
        });
        expect(arRes.columnMap.salesman).toBe(2);
        expect(arRes.columnMap.coach).toBe(3);
    });

    it("resolveCoachUserByLabel matches Coach/Head Coach in DB and pendingStaff", async () => {
        vi.spyOn(User, "findOne").mockImplementation((query) => {
            if (query?.role?.$in?.includes("Coach") && query?.name?.test("Coach Karim")) {
                return chainLean({ _id: COACH_ID, name: "Coach Karim", role: "Coach" });
            }
            return chainLean(null);
        });
        vi.spyOn(User, "find").mockImplementation(() => chainLean([]));

        const fromDb = await resolveCoachUserByLabel("Coach Karim");
        expect(fromDb).toBe(COACH_ID);

        const fromPending = await resolveCoachUserByLabel("New Coach Hany", {
            pendingStaff: [{ name: "New Coach Hany", email: "hany@gym.com", role: "Coach" }],
        });
        expect(fromPending).toBe("pending:hany@gym.com");

        const missing = await resolveCoachUserByLabel("Unknown Coach", {
            pendingStaff: [{ name: "Sara", email: "sara@gym.com", role: "Sales" }],
        });
        expect(missing).toBeNull();
    });

    it("buildDraftFromWorkbook with forcedEntityType extracts sales/coach/branch and flags unmatched assignees", async () => {
        const staffBuf = await makeXlsxBuffer(
            ["Name", "Email", "Role", "Phone", "Branch"],
            [
                ["Sara Rep", "sara@gym.com", "Sales", "01001112233", "Maadi"],
                ["Karim PT", "karim@gym.com", "Coach", "01004445566", "Maadi"],
            ]
        );
        const membersBuf = await makeXlsxBuffer(
            ["Name", "Phone", "Branch", "Assigned Sales", "Assigned Coach"],
            [
                ["Omar Member", "01012345678", "Maadi", "Sara Rep", "Karim PT"],
                ["Mona Member", "01098765432", "Maadi", "Ghost Sales", "Ghost Coach"],
            ]
        );

        const staffDraft = await buildDraftFromWorkbook({
            buffer: staffBuf,
            fileName: "staff.xlsx",
            forcedEntityType: "staff",
        });
        const membersDraft = await buildDraftFromWorkbook({
            buffer: membersBuf,
            fileName: "members.xlsx",
            forcedEntityType: "members",
        });

        vi.spyOn(User, "findOne").mockImplementation(() => chainLean(null));
        vi.spyOn(User, "find").mockImplementation(() => chainLean([]));

        const sections = [...staffDraft.sections, ...membersDraft.sections];
        await validateStaffAssigneesForSections(sections);

        const memberRows = membersDraft.sections[0].rows;
        expect(memberRows[0].issues).toEqual([]);
        expect(memberRows[0].status).toBe("ready");
        expect(memberRows[0].salesman).toBe("Sara Rep");
        expect(memberRows[0].coach).toBe("Karim PT");
        expect(memberRows[0].branch).toBe("Maadi");

        expect(memberRows[1].status).toBe("needs_review");
        expect(memberRows[1].issues).toContain("Unmatched sales rep: Ghost Sales");
        expect(memberRows[1].issues).toContain("Unmatched coach: Ghost Coach");
    });

    it("parses currency-formatted prices like '4,500 EGP' as amount rather than name", async () => {
        const cls = classifyColumns({
            headers: ["Package Name", "Duration", "Price", "Promotions"],
            dataRows: [
                ["1 Month Gold", "1 month", "4,500 EGP", "freeze_days:7"],
                ["3 Months VIP", "3 months", "10,500 EGP", "pt_sessions:2"],
            ],
        });
        expect(cls.columnMap.packageName).toBe(0);
        expect(cls.columnMap.duration).toBe(1);
        expect(cls.columnMap.amount).toBe(2);
        expect(cls.columnMap.name).toBeUndefined();

        const pkgBuf = await makeXlsxBuffer(
            ["Package Name", "Duration", "Price", "Promotions"],
            [
                ["1 Month Gold", "1 month", "4,500 EGP", "freeze_days:7"],
                ["3 Months VIP", "3 months", "10,500 EGP", "pt_sessions:2"],
            ]
        );
        const draft = await buildDraftFromWorkbook({
            buffer: pkgBuf,
            fileName: "packages.xlsx",
            forcedEntityType: "packages",
        });
        const rows = draft.sections[0].rows;
        expect(rows).toHaveLength(2);
        expect(rows[0].name).toBe("1 Month Gold");
        expect(rows[0].amount).toBe(4500);
        expect(rows[0].duration).toBe("1 month");
        expect(rows[0].promotions).toBe("freeze_days:7");
        expect(rows[0].status).toBe("ready");
    });

    it("parses package Branch column for single branch, comma-separated branches, and all branches", async () => {
        const pkgBuf = await makeXlsxBuffer(
            ["Package Name", "Duration", "Price", "Branch"],
            [
                ["All Gym", "1 month", "1200 EGP", "All branches"],
                ["Single Branch", "1 month", "1500 EGP", "branch1"],
                ["Multi Branch", "3 months", "4000 EGP", "branch1, branch2, branch6"],
            ]
        );
        const draft = await buildDraftFromWorkbook({
            buffer: pkgBuf,
            fileName: "packages.xlsx",
            forcedEntityType: "packages",
        });
        const rows = draft.sections[0].rows;
        expect(rows).toHaveLength(3);
        expect(rows[0].locationScope).toBe("all");
        expect(rows[0].branchKeys).toEqual([]);

        expect(rows[1].locationScope).toBe("branches");
        expect(rows[1].branchKeys).toEqual(["branch1"]);

        expect(rows[2].locationScope).toBe("branches");
        expect(rows[2].branchKeys).toEqual(["branch1", "branch2", "branch6"]);
        expect(draft.sections[0].packageMap[2].parsed.locationScope).toBe("branches");
        expect(draft.sections[0].packageMap[2].parsed.branchKeys).toEqual(["branch1", "branch2", "branch6"]);
    });

    it("buildTemplateWorkbookBuffer generates valid csv buffers for core tables", async () => {
        for (const entity of ["locations", "staff", "packages", "members", "contracts"]) {
            const { buffer, fileName } = await buildTemplateWorkbookBuffer(entity);
            expect(fileName).toBe(`${entity}-template.csv`);
            expect(Buffer.isBuffer(buffer)).toBe(true);
            expect(buffer.toString("utf8")).toContain("(Required)");
        }
    });

    it("runMigrationJob commits contracts with assignedSales, current_couch, and accurate expired vs active status", async () => {
        const createdMembers = [];
        vi.spyOn(MigrationAppliedRow, "findOne").mockImplementation(() => chainLean(null));
        vi.spyOn(MigrationAppliedRow, "create").mockResolvedValue({});
        vi.spyOn(MigrationJob, "findById").mockResolvedValue({
            _id: JOB_ID,
            draftId: DRAFT_ID,
            createdBy: OWNER_ID,
        });
        vi.spyOn(MigrationJob, "updateOne").mockResolvedValue({});
        vi.spyOn(MigrationDraft, "updateOne").mockResolvedValue({});
        vi.spyOn(MigrationDraftRows, "find").mockImplementation(() => chainLean([]));

        vi.spyOn(Location, "findOne").mockImplementation(() => chainLean({ _id: LOC_ID, name: "Maadi" }));
        vi.spyOn(Package, "findById").mockResolvedValue({
            _id: PKG_ID,
            name: "1 Month",
            duration: "1 month",
            price: 1000,
            freezeLimitDays: 0,
            accessType: "unlimited",
        });
        vi.spyOn(User, "findOne").mockImplementation((q) => {
            if (q?.role?.$in?.includes("Sales")) return chainLean({ _id: SALES_ID, name: "Sara", role: "Sales" });
            if (q?.role?.$in?.includes("Coach")) return chainLean({ _id: COACH_ID, name: "Karim", role: "Coach" });
            return chainLean(null);
        });
        vi.spyOn(User, "find").mockImplementation(() => chainLean([]));

        vi.spyOn(Tenant, "findById").mockImplementation(() => chainLean({
            _id: TENANT_ID,
            plan: { limits: { maxMembers: 1000, maxBranches: 10 } },
        }));
        vi.spyOn(Member, "countDocuments").mockResolvedValue(0);
        vi.spyOn(Member, "findOne").mockImplementation(() => chainLean(null));

        let seq = 1;
        vi.spyOn(Counter, "findOneAndUpdate").mockImplementation(async () => ({ seq: seq++ }));
        vi.spyOn(Member, "create").mockImplementation(async (doc) => {
            const saved = {
                ...doc,
                _id: new mongoose.Types.ObjectId(),
                subscriptions: [],
                userlog: [],
                save: async () => saved,
            };
            createdMembers.push(saved);
            return saved;
        });

        const pastStart = new Date(Date.now() - 90 * 86400000).toISOString();
        const pastEnd = new Date(Date.now() - 30 * 86400000).toISOString();
        const futureEnd = new Date(Date.now() + 30 * 86400000).toISOString();

        vi.spyOn(MigrationDraft, "findById").mockResolvedValue({
            _id: DRAFT_ID,
            createdBy: OWNER_ID,
            assigneeUserId: OWNER_ID,
            sections: [
                {
                    id: "sec-contracts",
                    sheetName: "Contracts",
                    entityType: "contracts",
                    include: true,
                    status: "ready",
                    branchMap: [{ key: "maadi", sheetValue: "Maadi", action: "match", locationId: LOC_ID }],
                    packageMap: [{ key: "pkg-1", label: "1 Month", action: "match", packageId: PKG_ID }],
                    rows: [
                        {
                            line: 1,
                            include: true,
                            status: "ready",
                            name: "Active Member",
                            phone: "01012345678",
                            phoneKey: "201012345678",
                            offerKind: "membership",
                            packageKey: "pkg-1",
                            amount: 1000,
                            date: new Date().toISOString(),
                            endDate: futureEnd,
                            branch: "Maadi",
                            branchKey: "maadi",
                            salesman: "Sara",
                            coach: "Karim",
                        },
                        {
                            line: 2,
                            include: true,
                            status: "ready",
                            name: "Expired Member",
                            phone: "01098765432",
                            phoneKey: "201098765432",
                            offerKind: "membership",
                            packageKey: "pkg-1",
                            amount: 1000,
                            date: pastStart,
                            endDate: pastEnd,
                            branch: "Maadi",
                            branchKey: "maadi",
                            salesman: "Sara",
                            coach: "Karim",
                        },
                    ],
                },
            ],
        });

        await runMigrationJob(JOB_ID, DRAFT_ID, TENANT_ID);

        expect(createdMembers).toHaveLength(2);
        const active = createdMembers[0];
        const expired = createdMembers[1];

        expect(String(active.assignedSales)).toBe(SALES_ID);
        expect(String(active.current_couch)).toBe(COACH_ID);
        expect(active.status).toBe("active");
        expect(active.subscriptions[0].subscriptionStatus).toBe("active");

        expect(String(expired.assignedSales)).toBe(SALES_ID);
        expect(String(expired.current_couch)).toBe(COACH_ID);
        expect(expired.status).toBe("expired");
        expect(expired.subscriptions[0].subscriptionStatus).toBe("expired");
    });
});
