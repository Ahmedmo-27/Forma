import { describe, it, expect, vi, beforeEach } from "vitest";
import { createRequire } from "module";
import mongoose from "mongoose";

const require = createRequire(import.meta.url);
const Member = require("../models/Member");
const User = require("../models/User");
const PackageExceptionRequest = require("../models/PackageExceptionRequest");
const ContractSignature = require("../models/ContractSignature");
const {
    getContracts,
    isSalesOwnContract,
} = require("../controllers/contractController");

const salesA = new mongoose.Types.ObjectId();
const salesB = new mongoose.Types.ObjectId();
const accountant = new mongoose.Types.ObjectId();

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

        const res = mockRes();
        await getContracts({
            query: {},
            user: { id: String(salesA), role: "Sales" },
            tenant: { settings: { locale: { timezone: "Africa/Cairo", currency: "EGP" } } },
        }, res);

        const body = res.json.mock.calls[0][0];
        expect(body.count).toBe(1);
        expect(body.contracts).toHaveLength(1);
        expect(String(body.contracts[0]._id)).toBe(String(ownSubId));
        expect(body.totalRevenue).toBe(1000);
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

        const res = mockRes();
        await getContracts({
            query: {},
            user: { id: String(accountant), role: "Accountant" },
            tenant: { settings: { locale: { timezone: "Africa/Cairo", currency: "EGP" } } },
        }, res);

        const body = res.json.mock.calls[0][0];
        expect(body.count).toBe(2);
        expect(body.contracts).toHaveLength(2);
    });
});
