import { describe, it, expect, vi, afterEach } from "vitest";
import { createRequire } from "module";

const requireCjs = createRequire(import.meta.url);
const clients = requireCjs("../controllers/coachingClientController");
const Member = requireCjs("../models/Member");
const User = requireCjs("../models/User");
const WorkoutPlan = requireCjs("../models/WorkoutPlan");
const NutritionPlan = requireCjs("../models/NutritionPlan");
const BodyMeasurement = requireCjs("../models/BodyMeasurement");

const COACH_ID = "64b000000000000000000c01";
const OTHER_COACH = "64b000000000000000000c02";
const day = (offset) => new Date(Date.now() + offset * 86400000);
const pt = (start, end) => ({ _id: `pt${start}`, sessions: 12, startDate: day(start), endDate: day(end) });
const membership = (start, end, ptSessions) => ({
    _id: `sub${start}`, startDate: day(start), endDate: day(end), packageSnapshot: { name: "Gold + PT", free_pt_sessions: ptSessions },
});

const M = {
    active: { _id: "64b000000000000000000a01", name: "Ali", current_couch: COACH_ID, pt_subscriptions: [pt(-10, 20)], PT_sessions: 12, used_PT_sessions: 4 },
    ending: { _id: "64b000000000000000000a02", name: "Basma", current_couch: COACH_ID, pt_subscriptions: [pt(-25, 3)] },
    expired: { _id: "64b000000000000000000a03", name: "Chadi", current_couch: COACH_ID, pt_subscriptions: [pt(-50, -5)] },
    old: { _id: "64b000000000000000000a04", name: "Dina", current_couch: COACH_ID, pt_subscriptions: [pt(-200, -100)] },
    other: { _id: "64b000000000000000000a05", name: "Ehab", current_couch: OTHER_COACH, pt_subscriptions: [pt(-3, 27)] },
    // A membership whose package includes PT sessions counts as PT.
    pkgPt: { _id: "64b000000000000000000a06", name: "Farah", current_couch: COACH_ID, pt_subscriptions: [], subscriptions: [membership(-5, 25, 4)] },
    // A package without PT sessions does not.
    pkgNoPt: { _id: "64b000000000000000000a07", name: "Hany", current_couch: COACH_ID, pt_subscriptions: [], subscriptions: [membership(-5, 25, 0)] },
    // Active PT but no coach assigned: nobody's client, not even the Head Coach's list.
    noCoach: { _id: "64b000000000000000000a08", name: "Ghada", current_couch: null, pt_subscriptions: [pt(-3, 27)] },
    // A refunded package with PT sessions doesn't count.
    refunded: { _id: "64b000000000000000000a09", name: "Iman", current_couch: COACH_ID, pt_subscriptions: [], subscriptions: [{ ...membership(-5, 25, 4), refundAmount: 100 }] },
};

function chain(value) {
    const c = { select: () => c, sort: () => c, lean: async () => value };
    return c;
}

function setup() {
    const find = vi.spyOn(Member, "find").mockImplementation((filter) => {
        let rows = Object.values(M);
        const couch = filter.current_couch;
        if (couch && couch.$ne === null) rows = rows.filter((m) => m.current_couch != null);
        else if (couch) rows = rows.filter((m) => m.current_couch === String(couch));
        return chain(rows);
    });
    vi.spyOn(WorkoutPlan, "find").mockReturnValue(chain([
        { _id: "w1", memberId: M.active._id, status: "published", version: 2, visibleToMember: true, hasUnpublishedChanges: false },
        { _id: "w2", memberId: M.expired._id, status: "published", version: 1, visibleToMember: true },
        { _id: "w3", memberId: M.ending._id, status: "draft", version: 0, visibleToMember: true, hasUnpublishedChanges: true },
    ]));
    vi.spyOn(NutritionPlan, "find").mockReturnValue(chain([]));
    vi.spyOn(BodyMeasurement, "aggregate").mockResolvedValue([{ _id: M.active._id, last: day(-2) }]);
    vi.spyOn(User, "find").mockReturnValue(chain([{ _id: COACH_ID, name: "Coach Sara", role: "Coach" }, { _id: OTHER_COACH, name: "Coach Omar", role: "Coach" }]));
    return find;
}

afterEach(() => vi.restoreAllMocks());

describe("PT clients list", () => {
    it("a coach sees their own clients with active PT: a PT purchase or a package with PT sessions", async () => {
        const find = setup();
        const out = await clients.listClients({ id: COACH_ID, role: "Coach" }, {});
        expect(find).toHaveBeenCalledWith(expect.objectContaining({ current_couch: COACH_ID }));
        expect(out.scope).toBe("mine");
        expect(out.coaches).toEqual([]);
        expect(out.clients.map((c) => c.name).sort()).toEqual(["Ali", "Basma", "Farah"]);
        const farah = out.clients.find((c) => c.name === "Farah");
        expect(farah.pt).toMatchObject({ active: true, sessions: 4, daysLeft: 25 });
    });

    it("queries members with either PT source", async () => {
        const find = setup();
        await clients.listClients({ id: COACH_ID, role: "Coach" }, {});
        const filter = find.mock.calls[0][0];
        expect(JSON.stringify(filter.$and[0])).toContain("subscriptions.packageSnapshot.free_pt_sessions");
        expect(JSON.stringify(filter.$and[0])).toContain("pt_subscriptions.0");
    });

    it("a coach can't widen the window with status=all or pick another coach", async () => {
        const find = setup();
        const out = await clients.listClients({ id: COACH_ID, role: "Coach" }, { status: "all", coachId: OTHER_COACH });
        expect(find).toHaveBeenCalledWith(expect.objectContaining({ current_couch: COACH_ID }));
        expect(out.clients.map((c) => c.name)).not.toContain("Dina");
        expect(out.clients.map((c) => c.name)).not.toContain("Ehab");
    });

    it("head coach sees every member with active PT and a coach, filters by coach and lists coaches", async () => {
        const find = setup();
        const active = await clients.listClients({ id: "64b000000000000000000c09", role: "Head Coach" }, {});
        expect(find).toHaveBeenCalledWith(expect.objectContaining({ current_couch: { $ne: null } }));
        expect(active.clients.map((c) => c.name).sort()).toEqual(["Ali", "Basma", "Ehab", "Farah"]);
        const all = await clients.listClients({ id: "64b000000000000000000c09", role: "Head Coach" }, { status: "all" });
        expect(all.clients.map((c) => c.name)).not.toContain("Ghada");
        expect(all.coaches).toHaveLength(2);
        await clients.listClients({ id: "64b000000000000000000c09", role: "Owner" }, { coachId: OTHER_COACH });
        expect(find).toHaveBeenLastCalledWith(expect.objectContaining({ current_couch: OTHER_COACH }));
    });

    it("builds rows with PT period, plan summaries and flags", async () => {
        setup();
        const out = await clients.listClients({ id: COACH_ID, role: "Coach" }, { status: "recent" });
        const byName = Object.fromEntries(out.clients.map((c) => [c.name, c]));
        expect(byName.Ali).toMatchObject({ ptStatus: "active", coachName: "Coach Sara", flags: [] });
        expect(byName.Ali.pt).toMatchObject({ active: true, daysLeft: 20, sessionsLeft: 8 });
        expect(byName.Ali.workout).toMatchObject({ status: "published", version: 2 });
        expect(byName.Ali.lastMeasuredAt).toBeInstanceOf(Date);
        expect(byName.Basma.flags).toEqual(expect.arrayContaining(["draft_unpublished", "pt_ending"]));
        expect(byName.Chadi.flags).toContain("pt_expired_visible");
        // Most urgent first.
        expect(out.clients[0].name).toBe("Chadi");
        // Cards count active clients plus recently ended ones, whatever tab is open.
        expect(out.counts).toMatchObject({ total: 3, pt_expired_visible: 1, pt_ending: 1 });
    });

    it("filters by flag and status and paginates", async () => {
        setup();
        const flagged = await clients.listClients({ id: COACH_ID, role: "Coach" }, { flag: "pt_ending" });
        expect(flagged.clients.map((c) => c.name)).toEqual(["Basma"]);
        const expired = await clients.listClients({ id: COACH_ID, role: "Coach" }, { status: "expired" });
        expect(expired.clients.map((c) => c.name)).toEqual(["Chadi"]);
        const paged = await clients.listClients({ id: COACH_ID, role: "Coach" }, { limit: 2, page: 2 });
        expect(paged).toMatchObject({ total: 3, pages: 2, page: 2 }); // Ali, Basma, Farah
        expect(paged.clients).toHaveLength(1);
    });

    it("flags a member without any plan", () => {
        const row = clients.buildClientRow(M.active, {});
        expect(row.flags).toEqual(["no_plan"]);
    });
});
