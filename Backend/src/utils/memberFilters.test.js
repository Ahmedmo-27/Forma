import { describe, it, expect, vi } from "vitest";
const {
    buildMemberListFilter,
    statsFilterFromListFilter,
    getMemberStatusStats,
    numericId,
    buildDateRange,
    isPhoneLikeQuery,
    phoneSearchVariants,
} = require("./memberFilters");
const { cairoDayBounds } = require("./revenueUtils");

describe("member list filters", () => {
    it("reads an S-prefixed system id as a number and never filters unassigned", () => {
        expect(numericId("S100")).toBe(100);
        expect(numericId("s12")).toBe(12);
        const filter = buildMemberListFilter({ search: "S100", status: "active" });
        expect(filter.status).toBe("active");
        expect(filter.$or).toEqual(expect.arrayContaining([
            { systemId: 100 },
            { memberId: 100 },
        ]));
        expect(filter.assignedSales).toBeUndefined();
        expect(JSON.stringify(filter)).not.toMatch(/unassigned/i);
    });

    it("searchField id matches only IDs, phone matches only phones", () => {
        const idOnly = JSON.stringify(buildMemberListFilter({ search: "01229004551", searchField: "id" }));
        expect(idOnly).not.toMatch(/phones|phoneKey|name/);
        expect(idOnly).toMatch(/systemId/);
        const phoneOnly = JSON.stringify(buildMemberListFilter({ search: "01229004551", searchField: "phone" }));
        expect(phoneOnly).not.toMatch(/systemId|memberId|name/);
        expect(phoneOnly).toMatch(/phones/);
        expect(buildMemberListFilter({ search: "abc", searchField: "id" }).$or).toEqual([{ _id: null }]);
    });

    it("maps m-prefixed search to memberId only", () => {
        const filter = buildMemberListFilter({ search: "m42" });
        expect(filter.$or).toEqual(expect.arrayContaining([
            { memberId: 42 },
        ]));
        expect(filter.$or).not.toEqual(expect.arrayContaining([
            { systemId: 42 },
        ]));
    });

    it("treats spaced and +20 phone queries as the same number", () => {
        expect(isPhoneLikeQuery("+20 122 900 4551")).toBe(true);
        expect(isPhoneLikeQuery("Ahmed")).toBe(false);
        expect(phoneSearchVariants("+20 122 900 4551")).toEqual(expect.arrayContaining([
            "201229004551",
            "01229004551",
            "1229004551",
        ]));
        expect(phoneSearchVariants("+201229004551")).toEqual(expect.arrayContaining([
            "201229004551",
            "01229004551",
        ]));

        const filter = buildMemberListFilter({ search: "+20 122 900 4551" });
        const phoneClauses = filter.$or.filter((clause) => clause.phones || clause.phoneKey);
        const serialized = JSON.stringify(phoneClauses);
        expect(serialized).toMatch(/01229004551/);
        expect(serialized).toMatch(/201229004551/);
        expect(filter.$or.some((clause) => clause.phoneKey === "201229004551")).toBe(true);
    });

    it("does not expand name searches into phone variants", () => {
        const filter = buildMemberListFilter({ search: "Ahmed" });
        expect(filter.$or).toEqual([
            { name: { $regex: "Ahmed", $options: "i" } },
            { phones: { $regex: "Ahmed", $options: "i" } },
        ]);
    });

    it("keeps status cards on the full book when extra filters are on", () => {
        const filter = buildMemberListFilter({
            status: "frozen",
            transferred: "true",
            recent: "true",
            expiringSoon: "true",
            assignedSales: "abc",
        });
        const stats = statsFilterFromListFilter(filter);
        expect(stats.assignedSales).toBe("abc");
        expect(stats.status).toBeUndefined();
        expect(stats.userlog).toBeUndefined();
        expect(stats.createdAt).toBeUndefined();
        expect(stats.$expr).toBeUndefined();
        expect(stats.$and?.some((c) => c.$expr)).toBeFalsy();
    });

    it("builds expiringSoon filter against the last subscription end date", () => {
        const filter = buildMemberListFilter({
            expiringSoon: "true",
        });
        expect(filter.status).toBe("active");
        expect(filter.$and).toEqual(expect.arrayContaining([
            { "subscriptions.0": { $exists: true } },
            expect.objectContaining({ $expr: expect.any(Object) }),
        ]));
        expect(filter.subscriptions).toBeUndefined();
        expect(filter["subscriptions.endDate"]).toBeUndefined();
    });

    describe("expiringWithinDays window", () => {
        function expiryClause(filter) {
            const clause = filter.$and.find((c) => c.$expr);
            const [gte, lte, notRefunded, notCancelled] = clause.$expr.$and;
            return { from: gte.$gte[1], to: lte.$lte[1], notRefunded, notCancelled };
        }
        function inWindow(filter, endDate) {
            const { from, to } = expiryClause(filter);
            return endDate >= from && endDate <= to;
        }
        function daysFromToday(days, hours = 12) {
            const d = new Date();
            d.setHours(0, 0, 0, 0);
            d.setDate(d.getDate() + days);
            d.setHours(hours, 0, 0, 0);
            return d;
        }

        it("includes today and day 30, excludes yesterday and day 31", () => {
            vi.useFakeTimers();
            vi.setSystemTime(new Date(2026, 11, 12, 9, 30));
            try {
                const filter = buildMemberListFilter({ expiringWithinDays: "30" });
                expect(filter.status).toBe("active");
                expect(inWindow(filter, daysFromToday(0, 0))).toBe(true);
                expect(inWindow(filter, daysFromToday(30, 23))).toBe(true);
                expect(inWindow(filter, daysFromToday(-1, 23))).toBe(false);
                expect(inWindow(filter, daysFromToday(31, 0))).toBe(false);
            } finally {
                vi.useRealTimers();
            }
        });

        it("skips refunded and cancelled last subscriptions", () => {
            const { notRefunded, notCancelled } = expiryClause(buildMemberListFilter({ expiringWithinDays: 30 }));
            expect(JSON.stringify(notRefunded)).toContain("refunded");
            expect(notRefunded.$ne[1]).toBe(true);
            expect(JSON.stringify(notCancelled)).toContain("cancelled");
            expect(notCancelled.$ne[1]).toBe(true);
        });

        it("keeps expiringSoon at 7 days and clamps or ignores bad windows", () => {
            vi.useFakeTimers();
            vi.setSystemTime(new Date(2026, 11, 12, 9, 30));
            try {
                const soon = buildMemberListFilter({ expiringSoon: "true" });
                expect(inWindow(soon, daysFromToday(7, 23))).toBe(true);
                expect(inWindow(soon, daysFromToday(8, 0))).toBe(false);

                const clamped = buildMemberListFilter({ expiringWithinDays: "500" });
                expect(inWindow(clamped, daysFromToday(90, 12))).toBe(true);
                expect(inWindow(clamped, daysFromToday(91, 12))).toBe(false);

                for (const bad of ["0", "-3", "abc", ""]) {
                    const f = buildMemberListFilter({ expiringWithinDays: bad });
                    expect(f.$and, bad).toBeUndefined();
                    expect(f.status, bad).toBeUndefined();
                }
            } finally {
                vi.useRealTimers();
            }
        });
    });

    it("casts string ObjectIds in aggregate $match for status counts", async () => {
        const Member = {
            aggregate: vi.fn(async () => [{
                total: [{ n: 10 }],
                blocked: [{ n: 1 }],
                active: [{ n: 4 }],
                frozen: [{ n: 1 }],
                expired: [{ n: 2 }],
                guest: [{ n: 3 }],
            }]),
        };
        const baseFilter = { assignedSales: "507f1f77bcf86cd799439011" };
        const stats = await getMemberStatusStats(Member, baseFilter);
        expect(stats).toEqual({ total: 10, active: 4, frozen: 1, expired: 2, guest: 3, blocked: 1 });
        expect(Member.aggregate).toHaveBeenCalledTimes(1);
        const pipeline = Member.aggregate.mock.calls[0][0];
        expect(String(pipeline[0].$match.assignedSales)).toBe("507f1f77bcf86cd799439011");
        expect(pipeline[0].$match.assignedSales).toEqual(expect.any(Object));
        expect(pipeline[0].$match.assignedSales.constructor.name).toBe("ObjectId");
        expect(pipeline[1].$facet.active[0].$match).toEqual({ status: "active", isBlocked: { $ne: true } });
        expect(pipeline[1].$facet.blocked[0].$match).toEqual({ isBlocked: true });
    });

    it("supports date period from/to and transfer type filtering in member list", () => {
        const { start, end } = cairoDayBounds("2026-05-01", "2026-05-31");
        const periodFilter = buildMemberListFilter({
            dateFrom: "2026-05-01",
            dateTo: "2026-05-31",
            dateField: "endDate",
            transferType: "bulk",
            assignedSales: "507f1f77bcf86cd799439011",
            currentCouch: "507f1f77bcf86cd799439012",
        });

        expect(periodFilter.userlog).toEqual({ $elemMatch: { type: "assign", text: /bulk/i } });
        expect(String(periodFilter.assignedSales)).toBe("507f1f77bcf86cd799439011");
        expect(String(periodFilter.current_couch)).toBe("507f1f77bcf86cd799439012");
        expect(periodFilter.$and).toEqual(expect.arrayContaining([
            expect.objectContaining({
                subscriptions: {
                    $elemMatch: {
                        endDate: { $gte: start, $lte: end },
                    },
                },
            }),
        ]));

        const neverFilter = buildMemberListFilter({ transferType: "never" });
        expect(neverFilter["userlog.type"]).toEqual({ $ne: "assign" });
    });

    it("filters blocked members explicitly and excludes blocked from normal statuses", () => {
        const activeFilter = buildMemberListFilter({ status: "active" });
        expect(activeFilter.status).toBe("active");
        expect(activeFilter.isBlocked).toEqual({ $ne: true });

        const blockedFilter = buildMemberListFilter({ status: "blocked" });
        expect(blockedFilter.status).toBeUndefined();
        expect(blockedFilter.isBlocked).toBe(true);

        const allFilter = buildMemberListFilter({ status: "all" });
        expect(allFilter.status).toBeUndefined();
        expect(allFilter.isBlocked).toBeUndefined();
    });

    it("ANDs transfer type with transfer-date period in one userlog $elemMatch", () => {
        const { start } = cairoDayBounds("2026-05-01", "2026-05-31");
        const filter = buildMemberListFilter({
            transferType: "bulk",
            dateFrom: "2026-05-01",
            dateTo: "2026-05-31",
            dateField: "transferDate",
        });
        expect(filter.userlog.$elemMatch.type).toBe("assign");
        expect(filter.userlog.$elemMatch.text).toEqual(/bulk/i);
        expect(filter.userlog.$elemMatch.createdAt.$gte).toEqual(start);
    });

    it("ANDs recent members with an explicit join-date period", () => {
        const filter = buildMemberListFilter({
            recent: "true",
            dateFrom: "2026-01-01",
            dateTo: "2026-06-30",
            dateField: "createdAt",
        });
        expect(filter.createdAt.$gte).toBeInstanceOf(Date);
        expect(filter.$and).toEqual(expect.arrayContaining([
            expect.objectContaining({
                createdAt: expect.objectContaining({
                    $gte: expect.any(Date),
                    $lte: expect.any(Date),
                }),
            }),
        ]));
    });

    it("ANDs expiringSoon with end-date period filters", () => {
        const { start, end } = cairoDayBounds("2026-05-01", "2026-05-31");
        const filter = buildMemberListFilter({
            expiringSoon: "true",
            dateFrom: "2026-05-01",
            dateTo: "2026-05-31",
            dateField: "endDate",
        });
        expect(filter.status).toBe("active");
        expect(filter.$and).toEqual(expect.arrayContaining([
            expect.objectContaining({ $expr: expect.any(Object) }),
            expect.objectContaining({
                subscriptions: {
                    $elemMatch: {
                        endDate: { $gte: start, $lte: end },
                    },
                },
            }),
        ]));
    });

    it("combines guest-report style filters (status, sales, coach, dates, source)", () => {
        const { start } = cairoDayBounds("2026-05-01", "2026-05-31");
        const filter = buildMemberListFilter({
            status: "guest",
            assignedSales: "507f1f77bcf86cd799439011",
            currentCouch: "507f1f77bcf86cd799439012",
            dateFrom: "2026-05-01",
            dateTo: "2026-05-31",
            dateField: "createdAt",
            source: "Walk in",
        });
        expect(filter.status).toBe("guest");
        expect(String(filter.assignedSales)).toBe("507f1f77bcf86cd799439011");
        expect(String(filter.current_couch)).toBe("507f1f77bcf86cd799439012");
        expect(filter.createdAt.$gte).toEqual(start);
        expect(filter.source).toBe("Walk in");
    });

    it("matches package + endDate on the SAME subscription via $elemMatch", () => {
        const packageId = "507f1f77bcf86cd799439099";
        const { start, end } = cairoDayBounds("2026-05-01", "2026-05-31");
        const filter = buildMemberListFilter({
            status: "expired",
            packageId,
            dateFrom: "2026-05-01",
            dateTo: "2026-05-31",
            dateField: "endDate",
            assignedSales: "507f1f77bcf86cd799439011",
            currentCouch: "507f1f77bcf86cd799439012",
            gender: "male",
            activityType: "gym",
        });

        expect(filter["subscriptions.package"]).toBeUndefined();
        expect(filter["subscriptions.endDate"]).toBeUndefined();
        expect(filter.gender).toBe("male");

        const elemClause = (filter.$and || []).find((c) => c.subscriptions?.$elemMatch);
        expect(elemClause).toBeDefined();
        expect(elemClause.subscriptions.$elemMatch.package).toBe(packageId);
        expect(elemClause.subscriptions.$elemMatch.endDate).toEqual({ $gte: start, $lte: end });
        // gym allows missing snapshot type (legacy default)
        expect(elemClause.subscriptions.$elemMatch.$or).toEqual(expect.arrayContaining([
            { "packageSnapshot.activityType": "gym" },
            { "packageSnapshot.activityType": null },
        ]));

        const mmaFilter = buildMemberListFilter({
            activityType: "mma",
            dateFrom: "2026-05-01",
            dateTo: "2026-05-31",
            dateField: "endDate",
        });
        const mmaElem = (mmaFilter.$and || []).find((c) => c.subscriptions?.$elemMatch);
        expect(mmaElem.subscriptions.$elemMatch["packageSnapshot.activityType"]).toBe("mma");
    });

    it("treats status All like no status filter", () => {
        const filter = buildMemberListFilter({ status: "All", gender: "female" });
        expect(filter.status).toBeUndefined();
        expect(filter.isBlocked).toBeUndefined();
        expect(filter.gender).toBe("female");
    });

    it("keeps prior $and clauses when search is combined with other filters", () => {
        const filter = buildMemberListFilter({
            packageId: "507f1f77bcf86cd799439099",
            dateFrom: "2026-05-01",
            dateTo: "2026-05-31",
            dateField: "endDate",
            search: "ahmed",
        });
        expect(filter.$or).toBeUndefined();
        expect(filter.$and).toEqual(expect.arrayContaining([
            expect.objectContaining({
                subscriptions: expect.objectContaining({ $elemMatch: expect.any(Object) }),
            }),
            expect.objectContaining({
                $or: expect.arrayContaining([
                    { name: expect.any(Object) },
                    { phones: expect.any(Object) },
                ]),
            }),
        ]));
    });

    it("uses Cairo day bounds for both ends of a date range", () => {
        const range = buildDateRange("2026-05-01", "2026-05-01");
        const { start, end } = cairoDayBounds("2026-05-01", "2026-05-01");
        expect(range.$gte).toEqual(start);
        expect(range.$lte).toEqual(end);
    });

    it("passes isBlocked: { $ne: true } in status facet matches", async () => {
        const Member = {
            aggregate: vi.fn(async () => [{
                total: [],
                blocked: [],
                active: [],
                frozen: [],
                expired: [],
                guest: [],
            }]),
        };
        const stats = await getMemberStatusStats(Member, {});
        expect(stats).toEqual({ total: 0, active: 0, frozen: 0, expired: 0, guest: 0, blocked: 0 });
        const facet = Member.aggregate.mock.calls[0][0][1].$facet;
        for (const status of ["active", "frozen", "expired", "guest"]) {
            expect(facet[status][0].$match).toEqual({ status, isBlocked: { $ne: true } });
        }
        expect(facet.blocked[0].$match).toEqual({ isBlocked: true });
    });
});

describe("buildMemberListFilter categories", () => {
    it("PT keeps members with PT sessions left", () => {
        expect(buildMemberListFilter({ categories: "PT" }).PT_sessions).toEqual({ $gt: 0 });
    });

    it("Primary Membership needs a subscription with a package", () => {
        const filter = buildMemberListFilter({ categories: "Primary Membership" });
        expect(filter.$and).toContainEqual({ subscriptions: { $elemMatch: { package: { $ne: null } } } });
    });

    it("All adds nothing", () => {
        expect(buildMemberListFilter({ categories: "All" })).toEqual({});
    });
});

describe("members report: status during the chosen dates", () => {
    const sift = require("sift").default || require("sift");
    const d = (s) => new Date(`${s}T12:00:00Z`);
    const sub = (start, end, extra = {}) => ({ startDate: d(start), endDate: d(end), ...extra });
    const members = [
        { name: "jan-only", status: "expired", subscriptions: [sub("2026-01-01", "2026-01-31")] },
        { name: "renewed", status: "active", subscriptions: [sub("2026-01-01", "2026-01-31"), sub("2026-01-31", "2026-03-31")] },
        { name: "refunded-jan", status: "expired", subscriptions: [sub("2026-01-01", "2026-01-31", { refunded: true })] },
        { name: "march", status: "active", subscriptions: [sub("2026-03-01", "2026-03-31")] },
    ];
    const run = (status, dateFrom, dateTo) => {
        const filter = buildMemberListFilter({ status, dateFrom, dateTo, statusInPeriod: "true" });
        return members.filter(sift(filter)).map((m) => m.name).sort();
    };

    it("active means a package overlapping the period, whatever today's status", () => {
        expect(run("active", "2026-01-10", "2026-01-20")).toEqual(["jan-only", "renewed"]);
        expect(run("active", "2026-03-10", "2026-03-20")).toEqual(["march", "renewed"]);
    });

    it("expired means a package ended in the period with nothing covering its close", () => {
        expect(run("expired", "2026-01-25", "2026-02-05")).toEqual(["jan-only"]);
    });

    it("keeps today's status when the flag is off", () => {
        const filter = buildMemberListFilter({ status: "active", dateFrom: "2026-01-10", dateTo: "2026-01-20" });
        expect(filter.status).toBe("active");
    });
});
