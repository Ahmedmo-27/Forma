import { describe, it, expect, vi, afterEach } from "vitest";
import { createRequire } from "module";
import mongoose from "mongoose";

const require = createRequire(import.meta.url);
const sift = require("sift").default || require("sift");
const Member = require("../models/Member");
const { buildMemberListFilter, statsFilterFromListFilter } = require("../utils/memberFilters");
const { getMembers } = require("../controllers/memberController");

const [X, Y, Z] = [1, 2, 3].map(() => new mongoose.Types.ObjectId());
const DAY = 86400000;
const pkg = (branches, from, to, extra = {}) => ({
    startDate: new Date(Date.now() + from * DAY),
    endDate: new Date(Date.now() + to * DAY),
    packageSnapshot: branches
        ? { locationScope: "branches", eligibleLocationIds: branches }
        : { locationScope: "all", eligibleLocationIds: [] },
    ...extra,
});
const members = [
    { name: "xy", status: "active", subscriptions: [pkg([X, Y], -5, 25)] },
    { name: "all", status: "active", subscriptions: [pkg(null, -5, 25)] },
    { name: "guest", status: "guest", subscriptions: [] },
    { name: "guest-x", status: "guest", createdLocationId: X, subscriptions: [] },
    { name: "member-y-added-at-x", status: "active", createdLocationId: X, subscriptions: [pkg([Y], -5, 25)] },
    { name: "no-terms", status: "active", subscriptions: [{ ...pkg(null, -5, 25), packageSnapshot: undefined }] },
    { name: "moved-z-to-x", status: "active", subscriptions: [pkg([Z], -60, -30), pkg([X], -5, 25)] },
    { name: "upcoming-z", status: "active", subscriptions: [pkg([X], -5, 25), pkg([Z], 25, 55)] },
    { name: "expired-z", status: "expired", subscriptions: [pkg([Z], -60, -30)] },
    { name: "refunded-to-guest", status: "guest", subscriptions: [pkg([Z], -5, 25, { refunded: true, refundAmount: 100 })] },
    { name: "used-up-z", status: "expired", subscriptions: [pkg([Z], -5, 25, { subscriptionStatus: "completed" })] },
    { name: "refunded-z", status: "active", subscriptions: [pkg([X], -5, 25), pkg([Z], -5, 25, { refunded: true })] },
];
const one = (id) => ({ mode: "one", locationId: String(id) });
const names = (filter) => members.filter(sift(filter)).map((m) => m.name).sort();
const at = (locationScope, query = {}) => names(buildMemberListFilter({ ...query, locationScope }));

afterEach(() => vi.restoreAllMocks());

describe("member lists follow the branches a member's packages unlock", () => {
    it("lists a member only at their packages' branches, and all-branch packages everywhere", () => {
        expect(at(one(X))).toEqual(["all", "guest", "guest-x", "moved-z-to-x", "no-terms", "refunded-to-guest", "refunded-z", "upcoming-z", "xy"]);
        expect(at(one(Y))).toEqual(["all", "guest", "member-y-added-at-x", "no-terms", "refunded-to-guest", "xy"]);
        expect(at(one(Z))).toEqual(["all", "expired-z", "guest", "no-terms", "refunded-to-guest", "upcoming-z", "used-up-z"]);
    });

    it("lists everyone for all locations, and the union for staff with some branches", () => {
        expect(at({ mode: "unrestricted" })).toHaveLength(members.length);
        expect(at(undefined)).toHaveLength(members.length);
        expect(at({ mode: "subset", locationIds: [String(Y), String(Z)] }))
            .toEqual(["all", "expired-z", "guest", "member-y-added-at-x", "no-terms", "refunded-to-guest", "upcoming-z", "used-up-z", "xy"]);
    });

    it("combines with status and search, and the status counts follow the branch too", () => {
        expect(at(one(Z), { status: "expired" })).toEqual(["expired-z", "used-up-z"]);
        expect(at(one(Z), { search: "xy" })).toEqual([]);
        const filter = buildMemberListFilter({ status: "expired", locationScope: one(Z) });
        expect(names(statsFilterFromListFilter(filter))).toEqual(at(one(Z)));
    });

    it("is a query MongoDB casting accepts", () => {
        expect(() => Member.find(buildMemberListFilter({ locationScope: one(X) })).cast(Member)).not.toThrow();
    });

    it("narrows a coach's own clients to the branch too", async () => {
        const find = vi.spyOn(Member, "find").mockReturnValue(
            ["select", "populate"].reduce((q, m) => ({ ...q, [m]() { return this; } }), { lean: async () => [] }),
        );
        const res = { status: vi.fn().mockReturnThis(), json: vi.fn() };
        await getMembers({ query: {}, locationScope: one(X), user: { id: String(X), role: "Coach" } }, res);
        const { current_couch: coach, ...branch } = find.mock.calls[0][0];
        expect(coach).toBe(String(X));
        expect(names(branch)).toEqual(at(one(X)));
        expect(res.status).toHaveBeenCalledWith(200);
    });
});
