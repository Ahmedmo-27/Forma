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
    const chain = { populate: vi.fn().mockReturnThis() };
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
        const reqChain = { populate: vi.fn() };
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
        const reqChain = { populate: vi.fn() };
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
        const reqChain = { populate: vi.fn() };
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
        const reqChain2 = { populate: vi.fn() };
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
});
