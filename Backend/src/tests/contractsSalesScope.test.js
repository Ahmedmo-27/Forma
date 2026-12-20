import { describe, it, expect, vi, beforeEach } from "vitest";
import { createRequire } from "module";
import mongoose from "mongoose";

const require = createRequire(import.meta.url);
const Member = require("../models/Member");
const User = require("../models/User");
const PackageExceptionRequest = require("../models/PackageExceptionRequest");
const ContractSignature = require("../models/ContractSignature");
const DropIn = require("../models/DropIn");
const {
    getContracts,
    isSalesOwnContract,
} = require("../controllers/contractController");
const { getResource } = require("../services/export/resources");

const salesA = new mongoose.Types.ObjectId();
const salesB = new mongoose.Types.ObjectId();
const accountant = new mongoose.Types.ObjectId();

function dropInFindChain(dropIns) {
    const chain = {};
    for (const m of ["populate", "sort"]) chain[m] = vi.fn().mockReturnValue(chain);
    chain.lean = vi.fn().mockResolvedValue(dropIns);
    return chain;
}

function sessionDropIn(soldById, amount, createdAt = new Date("2026-11-02")) {
    return {
        _id: new mongoose.Types.ObjectId(),
        kind: "session",
        amount,
        listPrice: amount,
        paymentMethod: "cash",
        createdAt,
        sessionId: { name: "Yoga" },
        locationId: { name: "Main" },
        slotId: null,
        createdBy: { _id: accountant, name: "Desk", role: "Receptionist" },
        soldBy: { _id: soldById, name: "Seller", role: "Sales" },
        memberId: { _id: new mongoose.Types.ObjectId(), name: "Guest", systemId: 9, status: "guest" },
    };
}

function mockRes() {
    return { status: vi.fn().mockReturnThis(), json: vi.fn() };
}

function memberFindChain(members) {
    const chain = { select: vi.fn().mockReturnThis(), populate: vi.fn().mockReturnThis() };
    // package → createdBy → approvedBy → salesManager → reviewedBy (resolves)
    chain.populate
        .mockReturnValueOnce(chain)
        .mockReturnValueOnce(chain)
        .mockReturnValueOnce(chain)
        .mockReturnValueOnce(chain)
        .mockReturnValueOnce(Promise.resolve(members));
    return chain;
}

describe("contracts sales scope", () => {
    beforeEach(() => {
        vi.restoreAllMocks();
    });

    describe("isSalesOwnContract", () => {
        it("matches attributed salesManager", () => {
            expect(isSalesOwnContract(
                { createdBy: accountant },
                { salesManager: { _id: salesA } },
                String(salesA),
            )).toBe(true);
            expect(isSalesOwnContract(
                { createdBy: accountant },
                { salesManager: { _id: salesA } },
                String(salesB),
            )).toBe(false);
        });

        it("matches creator when salesManager is unset", () => {
            expect(isSalesOwnContract(
                { createdBy: { _id: salesA } },
                { salesManager: null },
                String(salesA),
            )).toBe(true);
            expect(isSalesOwnContract(
                { createdBy: { _id: salesA } },
                { salesManager: null },
                String(salesB),
            )).toBe(false);
        });
    });

    it("returns only the logged-in Sales rep's contracts", async () => {
        const ownSubId = new mongoose.Types.ObjectId();
        const otherSubId = new mongoose.Types.ObjectId();
        const directSubId = new mongoose.Types.ObjectId();
        const start = new Date("2026-11-01");

        const members = [
            {
                _id: new mongoose.Types.ObjectId(),
                name: "Own Sale",
                systemId: 1,
                memberId: 1,
                status: "active",
                subscriptions: [{
                    _id: ownSubId,
                    subscriptionId: 101,
                    package: { name: "Gold", price: 1000, duration: "1 month", activityType: "gym" },
                    packageSnapshot: { name: "Gold", price: 1000, duration: "1 month", activityType: "gym" },
                    startDate: start,
                    endDate: new Date("2026-12-01"),
                    pricePaid: 1000,
                    createdAt: start,
                    createdBy: { _id: salesA, name: "Ali", role: "Sales" },
                    approvedBy: { _id: accountant, name: "Acc", role: "Accountant" },
                    salesManager: { _id: salesA, name: "Ali", role: "Sales" },
                }],
            },
            {
                _id: new mongoose.Types.ObjectId(),
                name: "Other Sale",
                systemId: 2,
                memberId: 2,
                status: "active",
                subscriptions: [{
                    _id: otherSubId,
                    subscriptionId: 102,
                    package: { name: "Silver", price: 800, duration: "1 month", activityType: "gym" },
                    packageSnapshot: { name: "Silver", price: 800, duration: "1 month", activityType: "gym" },
                    startDate: start,
                    endDate: new Date("2026-12-01"),
                    pricePaid: 800,
                    createdAt: start,
                    createdBy: { _id: salesB, name: "Basma", role: "Sales" },
                    approvedBy: { _id: accountant, name: "Acc", role: "Accountant" },
                    salesManager: { _id: salesB, name: "Basma", role: "Sales" },
                }],
            },
            {
                _id: new mongoose.Types.ObjectId(),
                name: "Direct Assign",
                systemId: 3,
                memberId: 3,
                status: "active",
                subscriptions: [{
                    _id: directSubId,
                    subscriptionId: 103,
                    package: { name: "Bronze", price: 500, duration: "1 month", activityType: "gym" },
                    packageSnapshot: { name: "Bronze", price: 500, duration: "1 month", activityType: "gym" },
                    startDate: start,
                    endDate: new Date("2026-12-01"),
                    pricePaid: 500,
                    createdAt: start,
                    createdBy: { _id: accountant, name: "Acc", role: "Accountant" },
                    approvedBy: { _id: accountant, name: "Acc", role: "Accountant" },
                    salesManager: null,
                }],
            },
        ];

        vi.spyOn(Member, "find").mockReturnValue(memberFindChain(members));
        vi.spyOn(PackageExceptionRequest, "find").mockReturnValue({
            populate: vi.fn().mockReturnThis().mockReturnValue({
                populate: vi.fn().mockResolvedValue([]),
            }),
        });
        // Make second populate resolve
        const reqChain = { select: vi.fn().mockReturnThis(), populate: vi.fn() };
        reqChain.populate
            .mockReturnValueOnce(reqChain)
            .mockResolvedValueOnce([]);
        PackageExceptionRequest.find.mockReturnValue(reqChain);

        vi.spyOn(User, "find").mockReturnValue({
            select: vi.fn().mockResolvedValue([{ _id: accountant }]),
        });
        vi.spyOn(ContractSignature, "find").mockReturnValue({
            select: vi.fn().mockReturnValue({ lean: vi.fn().mockResolvedValue([]) }),
        });

        const ownDropIn = sessionDropIn(salesA, 150);
        vi.spyOn(DropIn, "find").mockReturnValue(dropInFindChain([ownDropIn, sessionDropIn(salesB, 200)]));

        const res = mockRes();
        await getContracts({
            query: {},
            user: { id: String(salesA), role: "Sales" },
            tenant: { settings: { locale: { timezone: "Africa/Cairo", currency: "EGP" } } },
        }, res);

        const body = res.json.mock.calls[0][0];
        // Own package + own drop-in; the other rep's drop-in is hidden.
        expect(body.count).toBe(2);
        expect(body.contracts.map((c) => String(c._id))).toEqual([String(ownDropIn._id), String(ownSubId)]);
        expect(body.contracts[0]).toMatchObject({ type: "drop_in", netPaid: 150, source: "drop_in" });
        expect(String(body.contracts[0].salesManager._id)).toBe(String(salesA));
        expect(body.totalRevenue).toBe(1150);
        expect(body.dropInCount).toBe(1);
        expect(body.dropInRevenue).toBe(150);
    });

    it("returns all contracts for Accountant / Sales Manager", async () => {
        const subA = new mongoose.Types.ObjectId();
        const subB = new mongoose.Types.ObjectId();
        const start = new Date("2026-11-01");
        const members = [
            {
                _id: new mongoose.Types.ObjectId(),
                name: "A",
                systemId: 1,
                memberId: 1,
                status: "active",
                subscriptions: [{
                    _id: subA,
                    subscriptionId: 201,
                    package: { name: "Gold", price: 1000, duration: "1 month", activityType: "gym" },
                    packageSnapshot: { name: "Gold", price: 1000, duration: "1 month", activityType: "gym" },
                    startDate: start,
                    endDate: new Date("2026-12-01"),
                    pricePaid: 1000,
                    createdAt: start,
                    createdBy: { _id: salesA, name: "Ali", role: "Sales" },
                    approvedBy: { _id: accountant, name: "Acc", role: "Accountant" },
                    salesManager: { _id: salesA, name: "Ali", role: "Sales" },
                }],
            },
            {
                _id: new mongoose.Types.ObjectId(),
                name: "B",
                systemId: 2,
                memberId: 2,
                status: "active",
                subscriptions: [{
                    _id: subB,
                    subscriptionId: 202,
                    package: { name: "Silver", price: 800, duration: "1 month", activityType: "gym" },
                    packageSnapshot: { name: "Silver", price: 800, duration: "1 month", activityType: "gym" },
                    startDate: start,
                    endDate: new Date("2026-12-01"),
                    pricePaid: 800,
                    createdAt: start,
                    createdBy: { _id: salesB, name: "Basma", role: "Sales" },
                    approvedBy: { _id: accountant, name: "Acc", role: "Accountant" },
                    salesManager: { _id: salesB, name: "Basma", role: "Sales" },
                }],
            },
        ];

        vi.spyOn(Member, "find").mockReturnValue(memberFindChain(members));
        const reqChain = { select: vi.fn().mockReturnThis(), populate: vi.fn() };
        reqChain.populate
            .mockReturnValueOnce(reqChain)
            .mockResolvedValueOnce([]);
        vi.spyOn(PackageExceptionRequest, "find").mockReturnValue(reqChain);
        vi.spyOn(User, "find").mockReturnValue({
            select: vi.fn().mockResolvedValue([{ _id: accountant }]),
        });
        vi.spyOn(ContractSignature, "find").mockReturnValue({
            select: vi.fn().mockReturnValue({ lean: vi.fn().mockResolvedValue([]) }),
        });

        vi.spyOn(DropIn, "find").mockReturnValue(dropInFindChain([sessionDropIn(salesA, 150), sessionDropIn(salesB, 200)]));

        const res = mockRes();
        await getContracts({
            query: {},
            user: { id: String(accountant), role: "Accountant" },
            tenant: { settings: { locale: { timezone: "Africa/Cairo", currency: "EGP" } } },
        }, res);

        const body = res.json.mock.calls[0][0];
        expect(body.count).toBe(4);
        expect(body.contracts).toHaveLength(4);
        expect(body.totalRevenue).toBe(2150);
    });

    it("filters to drop-ins only, and skips them for review filters", async () => {
        const reqChain = { select: vi.fn().mockReturnThis(), populate: vi.fn() };
        reqChain.populate.mockReturnValueOnce(reqChain).mockResolvedValueOnce([]);
        vi.spyOn(PackageExceptionRequest, "find").mockReturnValue(reqChain);
        vi.spyOn(User, "find").mockReturnValue({ select: vi.fn().mockResolvedValue([{ _id: accountant }]) });
        vi.spyOn(ContractSignature, "find").mockReturnValue({
            select: vi.fn().mockReturnValue({ lean: vi.fn().mockResolvedValue([]) }),
        });
        const dropInFind = vi.spyOn(DropIn, "find").mockReturnValue(dropInFindChain([sessionDropIn(salesA, 150)]));
        vi.spyOn(Member, "find").mockReturnValue(memberFindChain([]));

        const onlyDropIns = mockRes();
        await getContracts({
            query: { type: "drop_in" },
            user: { id: String(accountant), role: "Accountant" },
            tenant: { settings: { locale: { timezone: "Africa/Cairo" } } },
        }, onlyDropIns);
        const body = onlyDropIns.json.mock.calls[0][0];
        expect(body.contracts.every((c) => c.type === "drop_in")).toBe(true);
        expect(body.count).toBe(1);

        dropInFind.mockClear();
        vi.spyOn(Member, "find").mockReturnValue(memberFindChain([]));
        const reqChain2 = { select: vi.fn().mockReturnThis(), populate: vi.fn() };
        reqChain2.populate.mockReturnValueOnce(reqChain2).mockResolvedValueOnce([]);
        vi.spyOn(PackageExceptionRequest, "find").mockReturnValue(reqChain2);
        const review = mockRes();
        await getContracts({
            query: { reviewStatus: "under_review" },
            user: { id: String(accountant), role: "Accountant" },
            tenant: { settings: { locale: { timezone: "Africa/Cairo" } } },
        }, review);
        expect(dropInFind).not.toHaveBeenCalled();
        expect(review.json.mock.calls[0][0]).toMatchObject({ count: 0 });
    });

    it("asks the database only for members with a sale in the added range, without their logs", async () => {
        const chain = memberFindChain([]);
        const memberFind = vi.spyOn(Member, "find").mockReturnValue(chain);
        const reqChain = { select: vi.fn().mockReturnThis(), populate: vi.fn() };
        reqChain.populate.mockReturnValueOnce(reqChain).mockResolvedValueOnce([]);
        vi.spyOn(PackageExceptionRequest, "find").mockReturnValue(reqChain);
        vi.spyOn(User, "find").mockReturnValue({ select: vi.fn().mockResolvedValue([]) });

        await getContracts({
            query: { type: "subscription", dateFrom: "2026-11-01", dateTo: "2026-11-30" },
            user: { id: String(accountant), role: "Accountant" },
            tenant: { settings: { locale: { timezone: "Africa/Cairo" } } },
        }, mockRes());

        // Cairo days (UTC+2); rows without createdAt fall back to startDate, as the page shows them.
        const range = { $gte: new Date("2026-10-31T22:00:00Z"), $lt: new Date("2026-11-30T22:00:00Z") };
        expect(memberFind.mock.calls[0][0].subscriptions).toEqual({
            $elemMatch: { $or: [{ createdAt: range }, { createdAt: null, startDate: range }] },
        });
        expect(chain.select.mock.calls[0][0]).not.toMatch(/userlog/);
    });

    describe("sales rep and package date filters", () => {
        const sub = (rep, subscriptionId, startDate, endDate) => ({
            _id: new mongoose.Types.ObjectId(),
            subscriptionId,
            packageSnapshot: { name: "Gold", price: 1000, duration: "1 month", activityType: "gym" },
            startDate: new Date(startDate),
            endDate: new Date(endDate),
            pricePaid: 1000,
            createdAt: new Date("2026-11-01"),
            createdBy: { _id: accountant, name: "Acc", role: "Accountant" },
            approvedBy: { _id: accountant, name: "Acc", role: "Accountant" },
            salesManager: { _id: rep, name: "Rep", role: "Sales" },
        });

        // The page and the Excel export must keep the same rows for the same filters.
        async function run(query) {
            const subscriptions = [
                // Ends 1 Dec 00:30 in Cairo, still 30 Nov in UTC.
                sub(salesA, 301, "2026-11-01T10:00:00Z", "2026-11-30T22:30:00Z"),
                sub(salesB, 302, "2026-11-20T10:00:00Z", "2027-01-20T10:00:00Z"),
            ];
            const member = { _id: new mongoose.Types.ObjectId(), name: "M", systemId: 1, memberId: 1, status: "active", subscriptions };
            const stub = () => {
                vi.spyOn(Member, "find").mockReturnValue(memberFindChain([member]));
                const reqChain = { select: vi.fn().mockReturnThis(), populate: vi.fn() };
                reqChain.populate.mockReturnValueOnce(reqChain).mockResolvedValueOnce([]);
                vi.spyOn(PackageExceptionRequest, "find").mockReturnValue(reqChain);
                vi.spyOn(User, "find").mockReturnValue({ select: vi.fn().mockResolvedValue([{ _id: accountant }]) });
                vi.spyOn(ContractSignature, "find").mockReturnValue({
                    select: vi.fn().mockReturnValue({ lean: vi.fn().mockResolvedValue([]) }),
                });
                vi.spyOn(DropIn, "find").mockReturnValue(dropInFindChain([sessionDropIn(salesA, 150), sessionDropIn(salesB, 200)]));
            };
            const req = {
                query,
                user: { id: String(accountant), role: "Accountant" },
                tenant: { settings: { locale: { timezone: "Africa/Cairo" } } },
            };
            stub();
            const res = mockRes();
            await getContracts(req, res);
            stub();
            // The export populates members one step fewer than the page.
            const exportChain = { populate: vi.fn() };
            exportChain.populate
                .mockReturnValueOnce(exportChain)
                .mockReturnValueOnce(exportChain)
                .mockReturnValueOnce(exportChain)
                .mockResolvedValueOnce([member]);
            Member.find.mockReturnValue(exportChain);
            const exported = await getResource("contracts").fetchRows(req);
            const body = res.json.mock.calls[0][0];
            expect(exported.rows.map((r) => r.netPaid).sort()).toEqual(body.contracts.map((c) => c.netPaid).sort());
            return body;
        }
        const ids = (body) => body.contracts.filter((c) => c.type === "subscription").map((c) => c.subscriptionId);

        it("keeps one rep's packages and drop-ins, totals included", async () => {
            const body = await run({ salesRep: String(salesA) });
            expect(ids(body)).toEqual([301]);
            expect(body).toMatchObject({ count: 2, totalRevenue: 1150, dropInCount: 1, dropInRevenue: 150 });
        });

        it("filters by package start and end day in the gym's timezone, without drop-ins", async () => {
            const starts = await run({ startFrom: "2026-11-20", startTo: "2026-11-20" });
            expect(ids(starts)).toEqual([302]);
            expect(starts).toMatchObject({ count: 1, dropInCount: 0 });

            expect(ids(await run({ endFrom: "2026-12-01", endTo: "2026-12-01" }))).toEqual([301]);
            expect(ids(await run({ endTo: "2026-11-30" }))).toEqual([]);
            expect(ids(await run({ startFrom: "2026-11-01", endFrom: "2027-01-01", salesRep: String(salesA) }))).toEqual([]);
        });

        it("applies the start and end days to drop-ins when only drop-ins are asked for", async () => {
            const day = { startFrom: "2026-11-02", startTo: "2026-11-02" };
            expect(await run({ type: "drop_in", ...day })).toMatchObject({ count: 2, dropInCount: 2, dropInRevenue: 350 });
            expect(await run({ type: "drop_in_class", ...day, salesRep: String(salesA) })).toMatchObject({ count: 1, totalRevenue: 150 });
            expect(await run({ type: "drop_in", endFrom: "2026-11-03", endTo: "2026-11-03" })).toMatchObject({ count: 0, totalRevenue: 0 });
        });
    });
});
