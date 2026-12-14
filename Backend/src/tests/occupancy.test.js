import { describe, it, expect, vi, afterEach } from "vitest";
import mongoose from "mongoose";

const Member = require("../models/Member");
const Location = require("../models/Location");
const SessionSlot = require("../models/SessionSlot");
const rules = require("../services/occupancy/rules");
const live = require("../services/occupancy/liveOccupancy");
const { occupancyBody, branchStatus } = require("../controllers/occupancyController");

const oid = () => new mongoose.Types.ObjectId();
const MIN = 60000;
const settings = rules.normalizeSettings({ visitMinutes: 120, classBufferMinutes: 15 });

function q(result) {
    const chain = {};
    for (const m of ["select", "populate", "sort", "limit", "lean", "exec"]) chain[m] = vi.fn(() => chain);
    chain.then = (resolve, reject) => Promise.resolve(result).then(resolve, reject);
    return chain;
}

afterEach(() => {
    vi.restoreAllMocks();
    live._cache.clear();
});

describe("visitEnd", () => {
    const at = new Date("2026-12-12T16:00:00Z");

    it("open gym counts for visitMinutes", () => {
        expect(rules.visitEnd(at, null, settings)).toEqual(new Date(at.getTime() + 120 * MIN));
    });

    it("a class counts until the class ends plus the buffer", () => {
        const slot = { startAt: new Date("2026-12-12T16:10:00Z"), endAt: new Date("2026-12-12T17:10:00Z") };
        expect(rules.visitEnd(at, slot, settings)).toEqual(new Date("2026-12-12T17:25:00Z"));
    });

    it("a slot that ended before the check-in falls back to visitMinutes", () => {
        const slot = { startAt: new Date("2026-12-12T13:00:00Z"), endAt: new Date("2026-12-12T14:00:00Z") };
        expect(rules.visitEnd(at, slot, settings)).toEqual(new Date(at.getTime() + 120 * MIN));
    });

    it("a slot far in the future falls back to visitMinutes", () => {
        const slot = { startAt: new Date("2026-12-13T16:00:00Z"), endAt: new Date("2026-12-13T17:00:00Z") };
        expect(rules.visitEnd(at, slot, settings)).toEqual(new Date(at.getTime() + 120 * MIN));
    });
});

describe("levelFor", () => {
    const s = rules.normalizeSettings({ busyAt: 40 });
    it.each([
        [0, "quiet"],
        [19, "quiet"],
        [20, "moderate"],
        [39, "moderate"],
        [40, "busy"],
        [59, "busy"],
        [60, "packed"],
    ])("%i members → %s", (count, level) => {
        expect(rules.levelFor(count, s)).toBe(level);
    });

    it("uses packedAt when set", () => {
        expect(rules.levelFor(50, rules.normalizeSettings({ busyAt: 40, packedAt: 50 }))).toBe("packed");
    });

    it("has no level without a busy number", () => {
        expect(rules.levelFor(100, rules.normalizeSettings({}))).toBeNull();
    });

    it("ignores a packedAt at or below busyAt", () => {
        expect(rules.normalizeSettings({ busyAt: 40, packedAt: 30 }).packedAt).toBeNull();
    });
});

describe("capacityPercent", () => {
    it("treats the packed number as 100%, capped", () => {
        const s = rules.normalizeSettings({ busyAt: 40 }); // packed = 60
        expect(rules.capacityPercent(15, s)).toBe(25);
        expect(rules.capacityPercent(90, s)).toBe(100);
        expect(rules.capacityPercent(10, rules.normalizeSettings({ busyAt: 40, packedAt: 50 }))).toBe(20);
        expect(rules.capacityPercent(10, rules.normalizeSettings({}))).toBeNull();
    });
});

describe("peak hours", () => {
    // Cairo is UTC+2 in December. 2026-12-12 is a Saturday (day 6).
    const tz = "Africa/Cairo";

    it("reads the wall clock in the gym's timezone", () => {
        expect(rules.wallClock(new Date("2026-12-12T16:30:00Z"), tz)).toEqual({ day: 6, minutes: 18 * 60 + 30 });
        // 23:30 UTC Saturday is 01:30 Sunday in Cairo.
        expect(rules.wallClock(new Date("2026-12-12T23:30:00Z"), tz)).toEqual({ day: 0, minutes: 90 });
    });

    it("is peak inside a window and not outside", () => {
        const windows = [{ day: 6, start: "17:00", end: "21:00" }, { day: 6, start: "07:00", end: "09:00" }];
        const inside = rules.peakInfo(windows, new Date("2026-12-12T16:30:00Z"), tz);
        expect(inside.isPeakNow).toBe(true);
        expect(inside.currentPeak).toEqual({ start: "17:00", end: "21:00" });
        expect(inside.today.map((w) => w.start)).toEqual(["07:00", "17:00"]);
        expect(inside.nextPeak).toBeNull();

        const morning = rules.peakInfo(windows, new Date("2026-12-12T08:00:00Z"), tz); // 10:00 Cairo
        expect(morning.isPeakNow).toBe(false);
        expect(morning.nextPeak).toEqual({ start: "17:00", end: "21:00" });
    });

    it("the end minute is not peak", () => {
        const windows = [{ day: 6, start: "17:00", end: "21:00" }];
        expect(rules.peakInfo(windows, new Date("2026-12-12T19:00:00Z"), tz).isPeakNow).toBe(false);
    });

    it("a window past midnight covers the next morning", () => {
        const windows = [{ day: 6, start: "22:00", end: "02:00" }];
        expect(rules.peakInfo(windows, new Date("2026-12-12T21:00:00Z"), tz).isPeakNow).toBe(true); // Sat 23:00
        expect(rules.peakInfo(windows, new Date("2026-12-12T23:30:00Z"), tz).isPeakNow).toBe(true); // Sun 01:30
        expect(rules.peakInfo(windows, new Date("2026-12-13T00:30:00Z"), tz).isPeakNow).toBe(false); // Sun 02:30
    });

    it("Saturday night wraps to Sunday", () => {
        expect(rules.windowCovers({ day: 6, start: "23:00", end: "01:00" }, 0, 30)).toBe(true);
    });
});

describe("countByBranch", () => {
    const now = new Date("2026-12-12T18:00:00Z");
    const a = { _id: oid(), name: "A", occupancy: { enabled: true, busyAt: 10 } };
    const b = { _id: oid(), name: "B", occupancy: { visitMinutes: 60 } };

    function mockEntries(entries, slots = []) {
        vi.spyOn(Member, "aggregate").mockResolvedValue(entries);
        vi.spyOn(SessionSlot, "find").mockImplementation(() => q(slots));
    }

    it("counts active visits per branch and drops ended ones", async () => {
        mockEntries([
            { memberId: oid(), at: new Date(now - 30 * MIN), locationId: a._id },
            { memberId: oid(), at: new Date(now - 119 * MIN), locationId: a._id },
            { memberId: oid(), at: new Date(now - 121 * MIN), locationId: a._id }, // ended
            { memberId: oid(), at: new Date(now - 61 * MIN), locationId: b._id }, // B visits are 60 min
            { memberId: oid(), at: new Date(now - 59 * MIN), locationId: b._id },
        ]);
        const { counts, unassigned } = await live.countByBranch({ locations: [a, b], now });
        expect(counts.get(String(a._id))).toBe(2);
        expect(counts.get(String(b._id))).toBe(1);
        expect(unassigned).toBe(0);
    });

    it("counts a member once, at the branch of their latest check-in", async () => {
        const m = oid();
        mockEntries([
            { memberId: m, at: new Date(now - 60 * MIN), locationId: a._id },
            { memberId: m, at: new Date(now - 10 * MIN), locationId: b._id },
        ]);
        const { counts } = await live.countByBranch({ locations: [a, b], now });
        expect(counts.get(String(a._id))).toBe(0);
        expect(counts.get(String(b._id))).toBe(1);
    });

    it("a class check-in counts until the slot ends plus the buffer", async () => {
        const slot = { _id: oid(), startAt: new Date(now - 150 * MIN), endAt: new Date(now - 10 * MIN) };
        mockEntries(
            [{ memberId: oid(), at: new Date(now - 160 * MIN), locationId: a._id, slotId: slot._id }],
            [slot]
        );
        // Over 120 minutes ago, but the class ended 10 min ago and the buffer is 15.
        const { counts } = await live.countByBranch({ locations: [a, b], now });
        expect(counts.get(String(a._id))).toBe(1);
    });

    it("matches a class check-in without slotId to its nearest slot", async () => {
        const sessionId = oid();
        const slot = { _id: oid(), sessionId, locationId: a._id, startAt: new Date(now - 150 * MIN), endAt: new Date(now - 5 * MIN) };
        mockEntries([{ memberId: oid(), at: new Date(now - 155 * MIN), locationId: a._id, sessionId }], [slot]);
        const { counts } = await live.countByBranch({ locations: [a, b], now });
        expect(counts.get(String(a._id))).toBe(1);
    });

    it("a check-in with no branch goes to the only branch", async () => {
        mockEntries([{ memberId: oid(), at: new Date(now - 10 * MIN), locationId: null }]);
        const { counts } = await live.countByBranch({ locations: [a], now });
        expect(counts.get(String(a._id))).toBe(1);
    });

    it("a check-in with no branch is unassigned in a multi-branch gym", async () => {
        mockEntries([{ memberId: oid(), at: new Date(now - 10 * MIN), locationId: null }]);
        const { counts, unassigned } = await live.countByBranch({ locations: [a, b], now });
        expect(counts.get(String(a._id)) + counts.get(String(b._id))).toBe(0);
        expect(unassigned).toBe(1);
    });

    it("liveOccupancy caches per tenant", async () => {
        const find = vi.spyOn(Location, "find").mockImplementation(() => q([a]));
        mockEntries([]);
        await live.liveOccupancy("t1", { now });
        await live.liveOccupancy("t1", { now });
        expect(find).toHaveBeenCalledTimes(1);
        live.invalidateOccupancy("t1");
        await live.liveOccupancy("t1", { now });
        expect(find).toHaveBeenCalledTimes(2);
    });
});

describe("member view", () => {
    const now = new Date("2026-12-12T16:30:00Z");

    it("hides the headcount unless the gym shows it", () => {
        const loc = { _id: oid(), name: "A", occupancy: { enabled: true, busyAt: 10 } };
        const hidden = branchStatus(loc, 12, now, "Africa/Cairo", { forMember: true });
        expect(hidden.count).toBeUndefined();
        expect(hidden.settings).toBeUndefined();
        expect(hidden.level).toBe("busy");

        loc.occupancy.showHeadcount = true;
        expect(branchStatus(loc, 12, now, "Africa/Cairo", { forMember: true }).count).toBe(12);
    });
});

describe("settings body", () => {
    const valid = {
        enabled: true,
        busyAt: 40,
        packedAt: 60,
        showHeadcount: false,
        visitMinutes: 120,
        classBufferMinutes: 15,
        peakHours: [{ day: 1, start: "17:00", end: "21:00" }],
    };

    it("accepts valid settings", () => {
        expect(occupancyBody.safeParse(valid).success).toBe(true);
    });

    it.each([
        ["packedAt at or below busyAt", { packedAt: 40 }],
        ["bad time", { peakHours: [{ day: 1, start: "25:00", end: "21:00" }] }],
        ["empty window", { peakHours: [{ day: 1, start: "17:00", end: "17:00" }] }],
        ["bad day", { peakHours: [{ day: 7, start: "17:00", end: "21:00" }] }],
        ["visit too long", { visitMinutes: 600 }],
        ["unknown field", { extra: 1 }],
    ])("rejects %s", (_label, patch) => {
        expect(occupancyBody.safeParse({ ...valid, ...patch }).success).toBe(false);
    });
});
