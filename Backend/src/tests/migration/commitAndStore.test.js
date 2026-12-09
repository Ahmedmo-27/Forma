const mongoose = require("mongoose");

const Member = require("../../models/Member");
const Package = require("../../models/Package");
const Location = require("../../models/Location");
const User = require("../../models/User");
const Tenant = require("../../models/Tenant");
const Counter = require("../../models/Counter");
const SharedPackageGroup = require("../../models/SharedPackageGroup");
const Product = require("../../models/Product");
const ProductCategory = require("../../models/ProductCategory");
const Vendor = require("../../models/Vendor");
const Sale = require("../../models/Sale");
const SessionModel = require("../../models/Session");
const SessionCategory = require("../../models/SessionCategory");
const MigrationDraft = require("../../models/MigrationDraft");
const MigrationJob = require("../../models/MigrationJob");
const MigrationAppliedRow = require("../../models/MigrationAppliedRow");
const MigrationDraftRows = require("../../models/MigrationDraftRows");
const AuditLog = require("../../models/AuditLog");

const passwordSetup = require("../../services/passwordSetupService");
const mailer = require("../../services/mailer");
const { runWithTenant } = require("../../context/tenantContext");

const { runMigrationJob } = require("../../services/migration/commitRunner");
const { resolveSalesUserByLabel } = require("../../services/migration/resolveSalesUserByLabel");
const { importStaffUser } = require("../../services/migration/importStaffUser");
const {
    replaceSectionRows,
    loadSectionRows,
    hydrateDraftSections,
    ROW_CHUNK_SIZE,
} = require("../../services/migration/draftRowsStore");

const TENANT_ID = new mongoose.Types.ObjectId().toString();
const OWNER_ID = new mongoose.Types.ObjectId().toString();
const SALES_GLOBAL_ID = new mongoose.Types.ObjectId().toString();
const SALES_ROW_ID = new mongoose.Types.ObjectId().toString();
const LOC_DEFAULT_ID = new mongoose.Types.ObjectId().toString();
const LOC_ZAMALEK_ID = new mongoose.Types.ObjectId().toString();
const PKG_SHARED_ID = new mongoose.Types.ObjectId().toString();
const PKG_DEP_ID = new mongoose.Types.ObjectId().toString();
const JOB_1_ID = new mongoose.Types.ObjectId().toString();
const JOB_2_ID = new mongoose.Types.ObjectId().toString();
const DRAFT_1_ID = new mongoose.Types.ObjectId().toString();
const DRAFT_2_ID = new mongoose.Types.ObjectId().toString();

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

describe("migration commit & storage gap behaviors", () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    test("draftRowsStore chunks >200 rows and round-trips via loadSectionRows & hydrateDraftSections", async () => {
        const storedChunks = [];
        vi.spyOn(MigrationDraftRows, "deleteMany").mockImplementation(async () => ({ deletedCount: 0 }));
        vi.spyOn(MigrationDraftRows, "insertMany").mockImplementation(async (docs) => {
            storedChunks.push(...docs);
            return docs;
        });
        vi.spyOn(MigrationDraftRows, "find").mockImplementation(() => ({
            sort: () => ({
                lean: async () => storedChunks,
            }),
        }));

        const total = ROW_CHUNK_SIZE + 55;
        const rows = Array.from({ length: total }, (_, idx) => ({
            line: idx + 1,
            name: `Member ${idx + 1}`,
            raw: ["huge", "cell", "data"],
        }));

        const res = await replaceSectionRows("draft-1", "sec-1", rows);
        expect(res.chunkCount).toBe(2);
        expect(res.totalRows).toBe(total);
        expect(storedChunks[0].rows[0].raw).toBeUndefined();

        const loaded = await loadSectionRows("draft-1", "sec-1");
        expect(loaded).toHaveLength(total);
        expect(loaded[total - 1].name).toBe(`Member ${total}`);

        const hydrated = await hydrateDraftSections({
            _id: "draft-1",
            sections: [{ id: "sec-1", rows: [], summary: { totalRows: total } }],
        });
        expect(hydrated[0].rows).toHaveLength(total);
        expect(hydrated[0].rowsPreview).toHaveLength(20);
        expect(hydrated[0].rowsStored).toBe(true);
    });

    test("resolveSalesUserByLabel resolves row salesman by exact name or username", async () => {
        const cache = new Map();
        vi.spyOn(User, "findOne").mockImplementationOnce(() => chainLean({ _id: SALES_ROW_ID, name: "Mona Adel" }));
        const id1 = await resolveSalesUserByLabel("Mona Adel", { cache });
        expect(id1).toBe(SALES_ROW_ID);

        const idCached = await resolveSalesUserByLabel("mona  adel", { cache });
        expect(idCached).toBe(SALES_ROW_ID);

        vi.spyOn(User, "findOne").mockImplementationOnce(() => chainLean(null));
        vi.spyOn(User, "find").mockImplementationOnce(() => chainLean([
            { _id: SALES_GLOBAL_ID, name: "Karim", username: "gym.karim.ali", email: "k@gym.com" },
        ]));
        const id2 = await resolveSalesUserByLabel("Karim Ali", { cache });
        expect(id2).toBe(SALES_GLOBAL_ID);
    });

    test("importStaffUser calls invite service and blocks when maxStaff remaining <= 0", async () => {
        vi.spyOn(mongoose.connection, "readyState", "get").mockReturnValue(1);
        vi.spyOn(User, "findOne").mockImplementation(() => chainLean(null));
        vi.spyOn(Tenant, "findById").mockImplementation(() => chainLean({
            _id: TENANT_ID,
            slug: "gym",
            name: "Leap Gym",
            limitOverrides: { maxStaff: 5, maxBranches: 1, maxMembers: 500 },
        }));
        vi.spyOn(Member, "countDocuments").mockResolvedValue(10);
        vi.spyOn(Location, "countDocuments").mockResolvedValue(1);

        // Over maxStaff limit (current 5 >= max 5)
        vi.spyOn(User, "countDocuments").mockResolvedValueOnce(5);
        const blocked = await runWithTenant({ tenantId: TENANT_ID }, () =>
            importStaffUser({ name: "Coach A", email: "coach@gym.com", phone: "01012345678", role: "Coach", createdBy: OWNER_ID })
        );
        expect(blocked.skipped).toBe(true);
        expect(blocked.reason).toMatch(/Plan limit/i);

        // Under maxStaff limit (current 2 < max 5)
        vi.spyOn(User, "countDocuments").mockResolvedValueOnce(2);
        vi.spyOn(User, "create").mockResolvedValueOnce({
            _id: "staff-1",
            email: "coach@gym.com",
            name: "Coach A",
        });
        const issueSpy = vi.spyOn(passwordSetup, "issueToken").mockResolvedValueOnce({
            token: "tok-123",
            expiresInHours: 72,
        });
        const mailSpy = vi.spyOn(mailer, "sendInvite").mockResolvedValueOnce({ sent: true });

        const ok = await runWithTenant({ tenantId: TENANT_ID }, () =>
            importStaffUser({ name: "Coach A", email: "coach@gym.com", phone: "01012345678", role: "Coach", createdBy: OWNER_ID })
        );
        expect(ok.invited).toBe(true);
        expect(issueSpy).toHaveBeenCalledWith(expect.objectContaining({
            userId: "staff-1",
            email: "coach@gym.com",
            purpose: "invite",
        }));
        expect(mailSpy).toHaveBeenCalledWith(expect.objectContaining({
            to: "coach@gym.com",
            kind: "staff",
        }));
    });

    test("runMigrationJob: sessions createdBy, phone mismatch guard, branch-aware products/retail, maxBranches limit, and applied-row resume", async () => {
        const appliedKeys = new Set(["sec-sessions:1"]); // line 1 already applied before crash
        const createdSessions = [];
        const createdProducts = [];
        const createdSales = [];
        const jobUpdates = [];
        let seq = 1000;

        vi.spyOn(mongoose.connection, "readyState", "get").mockReturnValue(1);
        vi.spyOn(Counter, "findOneAndUpdate").mockImplementation(async () => ({ seq: ++seq }));
        vi.spyOn(AuditLog, "create").mockResolvedValue({});

        vi.spyOn(Tenant, "findById").mockImplementation(() => chainLean({
            _id: TENANT_ID,
            slug: "gym",
            name: "Leap Gym",
            limitOverrides: { maxStaff: 5, maxBranches: 1, maxMembers: 500 },
        }));
        vi.spyOn(Member, "countDocuments").mockResolvedValue(10);
        vi.spyOn(User, "countDocuments").mockResolvedValue(2);
        vi.spyOn(Location, "countDocuments").mockResolvedValue(1); // at maxBranches = 1

        vi.spyOn(MigrationAppliedRow, "findOne").mockImplementation(({ sectionId, line }) => chainLean(
            appliedKeys.has(`${sectionId}:${line}`) ? { _id: "ar-1" } : null
        ));
        vi.spyOn(MigrationAppliedRow, "create").mockImplementation(async ({ sectionId, line }) => {
            appliedKeys.add(`${sectionId}:${line}`);
            return { _id: "ar-new" };
        });

        vi.spyOn(MigrationJob, "findById").mockResolvedValue({
            _id: JOB_1_ID,
            sectionIndex: 0,
            rowIndex: 0,
            processedRows: 0,
            rowErrors: [],
        });
        vi.spyOn(MigrationJob, "updateOne").mockImplementation(async (_filter, update) => {
            jobUpdates.push(update.$set);
            return { ok: 1 };
        });

        vi.spyOn(MigrationDraft, "findById").mockResolvedValue({
            _id: DRAFT_1_ID,
            createdBy: OWNER_ID,
            assigneeUserId: SALES_GLOBAL_ID,
            fileName: "multi.xlsx",
            sections: [
                {
                    id: "sec-loc",
                    include: true,
                    status: "ready",
                    entityType: "locations",
                    sheetName: "Branches",
                    branchMap: [
                        { key: "maadi", sheetValue: "Maadi", action: "create", createName: "Maadi" },
                    ],
                    rows: [
                        { line: 1, include: true, name: "Maadi", locationCode: "MAD" },
                    ],
                },
                {
                    id: "sec-sessions",
                    include: true,
                    status: "ready",
                    entityType: "sessions",
                    sheetName: "Sessions",
                    rows: [
                        { line: 1, include: true, name: "Already Imported Yoga", duration: 60, capacity: 15 },
                        { line: 2, include: true, name: "HIIT", duration: 45, capacity: 20 },
                    ],
                },
                {
                    id: "sec-retail",
                    include: true,
                    status: "ready",
                    entityType: "retail_sales",
                    sheetName: "Retail",
                    rows: [
                        {
                            line: 1,
                            include: true,
                            name: "Ali",
                            items: "Whey Protein 2kg",
                            receipt: "REC-4021",
                            amount: 1500,
                            branch: "Zamalek",
                            branchKey: "zamalek",
                        },
                    ],
                },
                {
                    id: "sec-members",
                    include: true,
                    status: "ready",
                    entityType: "members",
                    sheetName: "Members",
                    rows: [
                        {
                            line: 1,
                            include: true,
                            name: "Sara Ali",
                            phone: "01012345678",
                            phoneKey: "201012345678",
                        },
                    ],
                },
            ],
        });
        vi.spyOn(MigrationDraft, "updateOne").mockResolvedValue({ ok: 1 });

        vi.spyOn(Location, "findOne").mockImplementation((query) => {
            if (query && query.name && /zamalek/i.test(String(query.name))) {
                return chainLean({ _id: LOC_ZAMALEK_ID, name: "Zamalek" });
            }
            if (query && query.name && /maadi/i.test(String(query.name))) {
                return chainLean(null);
            }
            return chainLean({ _id: LOC_DEFAULT_ID, name: "Main" });
        });

        vi.spyOn(SessionModel, "findOne").mockImplementation(() => chainLean(null));
        vi.spyOn(SessionModel, "create").mockImplementation(async (doc) => {
            createdSessions.push(doc);
            return { _id: "cls-1", ...doc };
        });
        vi.spyOn(SessionCategory, "findOne").mockImplementation(() => chainLean(null));

        vi.spyOn(ProductCategory, "findOne").mockImplementation(() => chainLean({ _id: "pcat-1", name: "Imported" }));
        vi.spyOn(Vendor, "findOne").mockImplementation(() => chainLean({ _id: "vend-1", name: "Imported" }));
        vi.spyOn(Product, "findOne").mockImplementation(() => null);
        vi.spyOn(Product, "create").mockImplementation(async (doc) => {
            createdProducts.push(doc);
            return { _id: "prod-1", ...doc };
        });
        vi.spyOn(Sale, "create").mockImplementation(async (doc) => {
            createdSales.push(doc);
            return { _id: "sale-1", ...doc };
        });

        const existingMemberSave = vi.fn();
        vi.spyOn(Member, "findOne").mockImplementation(() => chainLean({
            _id: "mem-existing",
            name: "Mohamed Tarek",
            phoneKey: "201012345678",
            save: existingMemberSave,
        }));

        await runMigrationJob(JOB_1_ID, DRAFT_1_ID, TENANT_ID, { resume: true });

        // 1. Session line 1 was skipped by applied-row ledger; line 2 was created with createdBy
        expect(createdSessions).toHaveLength(1);
        expect(createdSessions[0].name).toBe("HIIT");
        expect(createdSessions[0].createdBy).toBe(OWNER_ID);

        // 2. Retail used branch location & item name & receipt number
        expect(createdProducts).toHaveLength(1);
        expect(createdProducts[0].locationId).toBe(LOC_ZAMALEK_ID);
        expect(createdProducts[0].name).toBe("Whey Protein 2kg");
        expect(createdSales).toHaveLength(1);
        expect(createdSales[0].receiptNumber).toBe(4021);
        expect(createdSales[0].items[0].name).toBe("Whey Protein 2kg");

        // 3. Phone name mismatch did NOT mutate/save existing member
        expect(existingMemberSave).not.toHaveBeenCalled();

        // 4. Final job update includes branch limit error & phone mismatch error
        const finalUpdate = jobUpdates.find((u) => u.status === "completed");
        expect(finalUpdate).toBeTruthy();
        expect(finalUpdate.rowErrors.some((e) => /Plan limit/i.test(e.reason))).toBe(true);
        expect(finalUpdate.rowErrors.some((e) => /different name/i.test(e.reason))).toBe(true);
    });

    test("runMigrationJob: shared otherNames creates SharedPackageGroup and deposits get paymentPlan", async () => {
        const sharedGroupsCreated = [];
        const savedMembers = [];
        let seq = 2000;

        vi.spyOn(mongoose.connection, "readyState", "get").mockReturnValue(1);
        vi.spyOn(Counter, "findOneAndUpdate").mockImplementation(async () => ({ seq: ++seq }));
        vi.spyOn(AuditLog, "create").mockResolvedValue({});

        vi.spyOn(Tenant, "findById").mockImplementation(() => chainLean({
            _id: TENANT_ID,
            slug: "gym",
            name: "Leap Gym",
            limitOverrides: { maxStaff: 5, maxBranches: 3, maxMembers: 500 },
        }));
        vi.spyOn(Member, "countDocuments").mockResolvedValue(10);
        vi.spyOn(User, "countDocuments").mockResolvedValue(2);
        vi.spyOn(Location, "countDocuments").mockResolvedValue(1);

        vi.spyOn(MigrationAppliedRow, "findOne").mockImplementation(() => chainLean(null));
        vi.spyOn(MigrationAppliedRow, "create").mockResolvedValue({ ok: 1 });
        vi.spyOn(MigrationJob, "findById").mockResolvedValue({
            _id: JOB_2_ID,
            sectionIndex: 0,
            rowIndex: 0,
            processedRows: 0,
            rowErrors: [],
        });
        const job2Updates = [];
        vi.spyOn(MigrationJob, "updateOne").mockImplementation(async (_f, u) => {
            if (u?.$set) job2Updates.push(u.$set);
            return { ok: 1 };
        });
        vi.spyOn(MigrationDraft, "updateOne").mockResolvedValue({ ok: 1 });

        vi.spyOn(MigrationDraft, "findById").mockResolvedValue({
            _id: DRAFT_2_ID,
            createdBy: OWNER_ID,
            assigneeUserId: SALES_GLOBAL_ID,
            fileName: "shared_deposit.xlsx",
            sections: [
                {
                    id: "sec-sales",
                    include: true,
                    status: "ready",
                    entityType: "sales_ledger",
                    sheetName: "Sales",
                    packageMap: [
                        { key: "k-shared", action: "match", packageId: PKG_SHARED_ID },
                        { key: "k-dep", action: "match", packageId: PKG_DEP_ID },
                    ],
                    rows: [
                        {
                            line: 1,
                            include: true,
                            name: "Primary Holder",
                            otherNames: ["Partner Guest"],
                            phone: "01055555555",
                            phoneKey: "201055555555",
                            offerKind: "membership",
                            packageKey: "k-shared",
                            amount: 4000,
                            salesman: "Mona",
                            date: "2025-03-14",
                        },
                        {
                            line: 2,
                            include: true,
                            name: "Deposit Holder",
                            phone: "01066666666",
                            phoneKey: "201066666666",
                            offerKind: "deposit",
                            packageKey: "k-dep",
                            amount: 500,
                            date: "2025-02-02",
                        },
                    ],
                },
            ],
        });

        vi.spyOn(Location, "findOne").mockImplementation(() => chainLean({ _id: LOC_DEFAULT_ID, name: "Main" }));
        vi.spyOn(User, "findOne").mockImplementation(() => chainLean({ _id: SALES_ROW_ID, name: "Mona" }));

        vi.spyOn(Package, "findById").mockImplementation((id) => chainLean(
            id === PKG_SHARED_ID
                ? { _id: PKG_SHARED_ID, name: "Couple 6M", duration: "6 months", price: 4000, isShared: true }
                : { _id: PKG_DEP_ID, name: "Gold 3M", duration: "3 months", price: 2000, isShared: false }
        ));

        vi.spyOn(Member, "findOne").mockImplementation(() => chainLean(null));
        vi.spyOn(Member, "create").mockImplementation(async (doc) => {
            const m = {
                _id: new mongoose.Types.ObjectId(),
                ...doc,
                subscriptions: [],
                userlog: [],
                save: async () => {
                    savedMembers.push(m);
                    return m;
                },
            };
            return m;
        });

        vi.spyOn(SharedPackageGroup, "create").mockImplementation(async (doc) => {
            sharedGroupsCreated.push(doc);
            return { _id: new mongoose.Types.ObjectId(), ...doc };
        });

        await runMigrationJob(JOB_2_ID, DRAFT_2_ID, TENANT_ID);

        // Shared package created SharedPackageGroup with primary + co-holder and row-resolved salesman
        const errors2 = job2Updates.find((u) => u.status === "completed")?.rowErrors || [];
        expect(errors2).toEqual([]);
        expect(sharedGroupsCreated).toHaveLength(1);
        expect(sharedGroupsCreated[0].holders).toHaveLength(2);
        const primarySaved = savedMembers.find((m) => m.name === "Primary Holder");
        expect(primarySaved.assignedSales).toBe(SALES_ROW_ID);
        expect(primarySaved.subscriptions[0].salesManager).toBe(SALES_ROW_ID);

        // Deposit holder got a subscription with paymentPlan.mode === "deposit"
        const depositSaved = savedMembers.find((m) => m.name === "Deposit Holder");
        expect(depositSaved).toBeTruthy();
        expect(depositSaved.subscriptions[0].paymentPlan.mode).toBe("deposit");
        expect(depositSaved.subscriptions[0].paymentPlan.amountPaidTotal).toBe(500);
        expect(depositSaved.subscriptions[0].paymentPlan.balanceDue).toBe(1500);

        // Revenue is dated by the sheet's sale date, not by when the import ran.
        expect(new Date(primarySaved.subscriptions[0].createdAt).toISOString().slice(0, 10)).toBe("2025-03-14");
        expect(new Date(depositSaved.subscriptions[0].createdAt).toISOString().slice(0, 10)).toBe("2025-02-02");
    });
});
