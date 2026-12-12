const mongoose = require("mongoose");

const Member = require("../../models/Member");
const Package = require("../../models/Package");
const Location = require("../../models/Location");
const DropIn = require("../../models/DropIn");
const User = require("../../models/User");
const Product = require("../../models/Product");
const ProductCategory = require("../../models/ProductCategory");
const Vendor = require("../../models/Vendor");
const Sale = require("../../models/Sale");
const StockMovement = require("../../models/StockMovement");
const SessionModel = require("../../models/Session");
const SessionCategory = require("../../models/SessionCategory");
const SessionSlot = require("../../models/SessionSlot");
const SessionSeries = require("../../models/SessionSeries");
const SlotBooking = require("../../models/SlotBooking");
const MemberOrder = require("../../models/MemberOrder");
const MemberPortalAccount = require("../../models/MemberPortalAccount");
const WaitlistEntry = require("../../models/WaitlistEntry");
const SharedPackageGroup = require("../../models/SharedPackageGroup");
const PasswordSetupToken = require("../../models/PasswordSetupToken");
const MigrationJob = require("../../models/MigrationJob");
const MigrationDraft = require("../../models/MigrationDraft");
const MigrationAppliedRow = require("../../models/MigrationAppliedRow");
const ImportLedgerEntry = require("../../models/ImportLedgerEntry");
const AuditLog = require("../../models/AuditLog");
const { runWithTenant } = require("../../context/tenantContext");

const { createImportLedger } = require("../../services/migration/importLedger");
const { undoImport, listUndoableImports, readLedger } = require("../../services/migration/importUndo");
const Counter = require("../../models/Counter");
const { findOrCreateCoHolder, NO_PHONE } = require("../../services/migration/commitRunner");

const TENANT_ID = new mongoose.Types.ObjectId().toString();
const USER_ID = new mongoose.Types.ObjectId().toString();
const JOB_ID = new mongoose.Types.ObjectId().toString();
const oid = () => new mongoose.Types.ObjectId();

/** Member.find stub that answers only queries asking for these members by _id. */
function membersById(docs) {
    return (filter = {}) => {
        const wanted = filter._id?.$in?.map(String);
        // Only plain "load these members" lookups; content queries (package / branch use) match nothing.
        if (!wanted || filter.subscriptions || filter.$or) return chain([]);
        return chain(docs.filter((d) => wanted.includes(String(d._id))));
    };
}

function chain(value) {
    const q = {
        select: () => q,
        sort: () => q,
        limit: () => q,
        populate: () => q,
        lean: async () => value,
        exec: async () => value,
        then: (resolve, reject) => Promise.resolve(value).then(resolve, reject),
    };
    return q;
}

const ALL_MODELS = [
    Member, Package, Location, DropIn, User, Product, ProductCategory, Vendor, Sale, StockMovement,
    SessionModel, SessionCategory, SessionSlot, SessionSeries, SlotBooking, MemberOrder,
    MemberPortalAccount, WaitlistEntry, SharedPackageGroup, PasswordSetupToken,
];

/** Every model answers "nothing found" and records deletes / updates. */
function stubModels() {
    const deletes = [];
    const updates = [];
    for (const Model of ALL_MODELS) {
        vi.spyOn(Model, "find").mockImplementation(() => chain([]));
        vi.spyOn(Model, "exists").mockResolvedValue(null);
        vi.spyOn(Model, "deleteMany").mockImplementation(async (filter) => {
            deletes.push({ model: Model.modelName, filter });
            return { deletedCount: filter?._id?.$in?.length || 1 };
        });
        vi.spyOn(Model, "updateOne").mockImplementation(async (filter, update) => {
            updates.push({ model: Model.modelName, filter, update });
            return { modifiedCount: 1 };
        });
    }
    return { deletes, updates };
}

function stubJob(job, entries) {
    const jobUpdates = [];
    vi.spyOn(MigrationJob, "findOne").mockImplementation(() => chain(job));
    vi.spyOn(MigrationJob, "exists").mockResolvedValue(null);
    vi.spyOn(MigrationJob, "findOneAndUpdate").mockImplementation(() => chain({ ...job, undo: { status: "running" } }));
    vi.spyOn(MigrationJob, "updateOne").mockImplementation(async (filter, update) => {
        jobUpdates.push(update);
        return {};
    });
    vi.spyOn(ImportLedgerEntry, "find").mockImplementation(() => chain(entries));
    vi.spyOn(ImportLedgerEntry, "updateMany").mockResolvedValue({});
    vi.spyOn(ImportLedgerEntry, "exists").mockResolvedValue(null);
    vi.spyOn(MigrationAppliedRow, "deleteMany").mockResolvedValue({});
    vi.spyOn(AuditLog, "create").mockResolvedValue({});
    return jobUpdates;
}

const tenant = (fn) => runWithTenant({ tenantId: TENANT_ID }, fn);

describe("import undo", () => {
    beforeEach(() => {
        vi.spyOn(mongoose.connection, "readyState", "get").mockReturnValue(1);
    });
    afterEach(() => {
        vi.restoreAllMocks();
    });

    test("ledger records creates first, and snapshots an existing member only once", async () => {
        const created = [];
        vi.spyOn(ImportLedgerEntry, "create").mockImplementation(async (doc) => {
            created.push(doc);
            return doc;
        });
        vi.spyOn(ImportLedgerEntry, "findOne").mockImplementation(() => chain(null));

        await tenant(async () => {
            const ledger = createImportLedger(JOB_ID);
            const newMemberId = await ledger.willCreate("Member", "sec-1");
            expect(created[0]).toMatchObject({ op: "create", model: "Member", docId: newMemberId });

            // A member this job created is never snapshotted (undo deletes it).
            await ledger.beforeMemberChange({ _id: newMemberId, assignedSales: null }, "sec-1");
            expect(created).toHaveLength(1);

            const existing = { _id: oid(), status: "guest", isMember: false, assignedSales: null, PT_sessions: 2 };
            await ledger.beforeMemberChange(existing, "sec-1");
            await ledger.beforeMemberChange(existing, "sec-1");
            const snaps = created.filter((e) => e.op === "memberBefore");
            expect(snaps).toHaveLength(1);
            expect(snaps[0].before.fields).toMatchObject({ status: "guest", isMember: false, PT_sessions: 2 });
            expect(snaps[0].before.missing).toContain("memberId");

            await ledger.memberPush(existing, { subscriptionIds: [5001], userlogIds: [oid()] }, "sec-1");
            expect(created.at(-1)).toMatchObject({ op: "memberPush", subscriptionIds: [5001] });
        });
    });

    test("a job without a ledger records nothing", async () => {
        const createSpy = vi.spyOn(ImportLedgerEntry, "create");
        const ledger = createImportLedger(null);
        const id = await ledger.willCreate("Member");
        expect(id).toBeInstanceOf(mongoose.Types.ObjectId);
        expect(createSpy).not.toHaveBeenCalled();
    });

    test("undo deletes created records, pulls pushed rows and restores existing members", async () => {
        const memberNew = oid();
        const memberOld = oid();
        const pkg = oid();
        const loc = oid();
        const staff = oid();
        const logId = oid();
        const entries = [
            { op: "create", model: "Location", docId: loc },
            { op: "create", model: "Package", docId: pkg },
            { op: "create", model: "User", docId: staff },
            { op: "create", model: "Member", docId: memberNew },
            { op: "memberPush", model: "Member", docId: memberNew, subscriptionIds: [101] },
            { op: "memberBefore", model: "Member", docId: memberOld, before: { fields: { status: "guest", isMember: false }, missing: ["memberId", "barcode"] } },
            { op: "memberPush", model: "Member", docId: memberOld, subscriptionIds: [102, 103], userlogIds: [logId] },
            { op: "sharedGroup", model: "SharedPackageGroup", subscriptionIds: [102, 103] },
        ];
        const { deletes, updates } = stubModels();
        // The new member holds only the import's subscription: no conflict.
        Member.find.mockImplementation(membersById([{ _id: memberNew, name: "New", subscriptions: [{ subscriptionId: 101 }], userlog: [] }]));
        const jobUpdates = stubJob({ _id: JOB_ID, createdBy: USER_ID, ledgerVersion: 1, status: "completed", finishedAt: new Date() }, entries);

        const result = await tenant(() => undoImport(JOB_ID, USER_ID));
        expect(result.undone).toBe(true);

        const order = deletes.map((d) => d.model);
        expect(order.indexOf("SharedPackageGroup")).toBeLessThan(order.indexOf("Member"));
        expect(order.indexOf("Member")).toBeLessThan(order.indexOf("Package"));
        expect(order.indexOf("Package")).toBeLessThan(order.indexOf("Location"));
        expect(deletes.find((d) => d.model === "Member").filter._id.$in.map(String)).toEqual([String(memberNew)]);
        expect(deletes.find((d) => d.model === "SharedPackageGroup").filter).toEqual({ "holders.subscriptionId": { $in: [102, 103] } });
        expect(deletes.some((d) => d.model === "PasswordSetupToken")).toBe(true);

        const pull = updates.find((u) => u.update.$pull);
        expect(String(pull.filter._id)).toBe(String(memberOld));
        expect(pull.update.$pull.subscriptions).toEqual({ subscriptionId: { $in: [102, 103] } });
        const restore = updates.find((u) => u.update.$set);
        expect(restore.update.$set).toEqual({ status: "guest", isMember: false });
        expect(restore.update.$unset).toEqual({ memberId: "", barcode: "" });
        // The new member is deleted, never "restored".
        expect(updates.every((u) => String(u.filter._id) !== String(memberNew))).toBe(true);

        expect(jobUpdates.at(-1).$set["undo.status"]).toBe("done");
        expect(MigrationAppliedRow.deleteMany).toHaveBeenCalledWith({ jobId: JOB_ID });
    });

    test("undo stops with conflicts when an imported member got a new subscription", async () => {
        const memberNew = oid();
        const entries = [
            { op: "create", model: "Member", docId: memberNew },
            { op: "memberPush", model: "Member", docId: memberNew, subscriptionIds: [101] },
        ];
        const { deletes } = stubModels();
        Member.find.mockImplementation(membersById([{
            _id: memberNew, name: "Sara", subscriptions: [{ subscriptionId: 101 }, { subscriptionId: 999 }], userlog: [],
        }]));
        const jobUpdates = stubJob({ _id: JOB_ID, createdBy: USER_ID, ledgerVersion: 1, status: "completed", finishedAt: new Date() }, entries);

        const error = await tenant(() => undoImport(JOB_ID, USER_ID)).catch((e) => e);
        expect(error.statusCode).toBe(409);
        expect(error.conflicts).toEqual([{ reason: "Member has a subscription added after the import", name: "Sara" }]);
        expect(deletes).toHaveLength(0);
        // The lock is released so the user can fix the data and try again.
        expect(jobUpdates.at(-1).$set["undo.status"]).toBeNull();
    });

    test("undo of an older import is blocked while a newer import touched the same records", async () => {
        const member = oid();
        const entries = [
            { op: "memberBefore", model: "Member", docId: member, before: { fields: { status: "guest" }, missing: [] } },
            { op: "memberPush", model: "Member", docId: member, subscriptionIds: [11] },
        ];
        const { deletes } = stubModels();
        const startedAt = new Date(Date.now() - 60000);
        stubJob({ _id: JOB_ID, createdBy: USER_ID, ledgerVersion: 1, status: "completed", createdAt: startedAt, finishedAt: new Date() }, entries);
        ImportLedgerEntry.exists.mockImplementation(async (filter) => {
            expect(filter.jobId).toEqual({ $ne: JOB_ID });
            expect(filter.createdAt).toEqual({ $gt: startedAt });
            expect(filter.docId.$in.map(String)).toEqual([String(member)]);
            return { _id: oid() };
        });

        const error = await tenant(() => undoImport(JOB_ID, USER_ID)).catch((e) => e);
        expect(error.statusCode).toBe(409);
        expect(error.conflicts[0].reason).toMatch(/newer import/i);
        expect(deletes).toHaveLength(0);
    });

    test("imports from before undo existed are refused", async () => {
        stubJob({ _id: JOB_ID, createdBy: USER_ID, ledgerVersion: 0, status: "completed" }, []);
        const error = await tenant(() => undoImport(JOB_ID, USER_ID)).catch((e) => e);
        expect(error.statusCode).toBe(400);
    });

    test("someone else's import is not found", async () => {
        vi.spyOn(MigrationJob, "findOne").mockImplementation((filter) => {
            expect(filter.createdBy).toBe(USER_ID);
            return chain(null);
        });
        const error = await tenant(() => undoImport(JOB_ID, USER_ID)).catch((e) => e);
        expect(error.statusCode).toBe(404);
    });

    test("list shows only the caller's undoable imports with their file names", async () => {
        const draftId = oid();
        const findSpy = vi.spyOn(MigrationJob, "find").mockImplementation(() => chain([{
            _id: JOB_ID, draftId, status: "completed", fileName: "multi", createdAt: new Date(), createdMembers: 3,
        }]));
        vi.spyOn(MigrationDraft, "find").mockImplementation(() => chain([{
            _id: draftId,
            fileName: "multi",
            sections: [
                { sheetName: "members.csv", entityType: "members", include: true, status: "ready" },
                { sheetName: "skip.csv", entityType: "unknown" },
            ],
        }]));
        const list = await tenant(() => listUndoableImports(USER_ID));
        expect(findSpy.mock.calls[0][0]).toMatchObject({ createdBy: USER_ID, ledgerVersion: { $gte: 1 } });
        expect(list).toHaveLength(1);
        expect(list[0].files).toEqual([{ name: "members.csv", entityType: "members" }]);
        expect(list[0].summary.membersCreated).toBe(3);
    });

    test("share partners named without a phone are created with a placeholder that passes validation", async () => {
        vi.spyOn(Member, "findOne").mockImplementation(() => chain(null));
        vi.spyOn(Counter, "findOneAndUpdate").mockImplementation(async () => ({ seq: 500 }));
        let created = null;
        vi.spyOn(Member, "create").mockImplementation(async (doc) => {
            created = doc;
            // Run the real schema validation on what the import would save.
            await new Member({ ...doc, tenantId: TENANT_ID }).validate();
            return doc;
        });
        const counters = { createdMembers: 0 };
        await tenant(() => findOrCreateCoHolder("Brand New Partner", { userId: USER_ID, counters }));
        expect(created.phones).toBe(NO_PHONE);
        expect(created.phoneKey).toBe("");
        expect(counters.createdMembers).toBe(1);
    });

    test("an existing phoneless partner gets the placeholder so its next save validates", async () => {
        const partner = new Member({ tenantId: TENANT_ID, systemId: 9, name: "Old Partner", phones: "x", phoneKey: "", createdBy: USER_ID });
        partner.phones = "";
        vi.spyOn(Member, "findOne").mockImplementation(() => chain(partner));
        const found = await tenant(() => findOrCreateCoHolder("Old Partner", { userId: USER_ID, counters: {} }));
        expect(found.phones).toBe(NO_PHONE);
        await expect(tenant(() => found.validate())).resolves.toBeUndefined();
    });

    test("readLedger collects job subscription ids from pushes and shared groups", () => {
        const ledger = readLedger([
            { op: "memberPush", docId: oid(), subscriptionIds: [1, 2] },
            { op: "sharedGroup", subscriptionIds: [3] },
        ]);
        expect([...ledger.jobSubscriptionIds].sort()).toEqual([1, 2, 3]);
        expect(ledger.sharedSubscriptionIds).toEqual([3]);
    });
});
