import { describe, it, expect } from "vitest";
import { createRequire } from "module";

const { buildPtReport } = createRequire(import.meta.url)("../services/ptReport");

const now = new Date("2026-12-16T12:00:00.000Z");
const day = (offset) => new Date(now.getTime() + offset * 86400000);
const start = day(-10);
const end = day(0);
const coaches = [{ id: "sara", name: "Sara" }, { id: "omar", name: "Omar" }, { id: "idle", name: "Idle" }];
const pack = (over) => ({ sessions: 10, pricePaid: 5000, startDate: day(-5), endDate: day(20), createdAt: day(-5), ...over });
const log = (offset, over) => ({ type: "pt-session", createdAt: day(offset), ...over });

const members = [
    // Moved from Sara to Omar: each session stays with the coach who gave it; a log with no stamp goes to the current coach.
    { _id: "a", name: "Ali", phones: "010", current_couch: "omar", PT_sessions: 10, used_PT_sessions: 5, pt_subscriptions: [pack()],
        userlog: [log(-4, { coachId: "sara", sessionCount: 2 }), log(-2, { coachId: "omar" }), log(-1), log(-30, { coachId: "omar" }), { type: "check-in", createdAt: day(-1) }] },
    // Part refund counts the rest; a full refund is not a sale; a pack sold before the period is not counted.
    { _id: "b", name: "Basma", current_couch: "sara", PT_sessions: 10, used_PT_sessions: 8,
        pt_subscriptions: [pack({ pricePaid: 3000, refundAmount: 1000 }), pack({ refundAmount: 5000 }), pack({ createdAt: day(-40) })] },
    { _id: "c", name: "Chadi", current_couch: null, PT_sessions: 4, used_PT_sessions: 0, userlog: [log(-3, { coachId: null })] },
    { _id: "d", name: "Dina", current_couch: "left", PT_sessions: 0, userlog: [log(-3, { coachId: "left" })] },
];
const build = (over) => buildPtReport({ members, coaches, names: new Map([["left", "Former"]]), start, end, now, viewer: { id: "o", role: "Owner" }, ...over });
const byId = (report) => Object.fromEntries(report.coaches.map((row) => [row.id, row]));

describe("PT report", () => {
    it("credits sessions to the coach who gave them and sales to the current coach", () => {
        const rows = byId(build());
        expect(rows.sara).toMatchObject({ sessions: 2, packages: 1, revenue: 2000, activeClients: 1, sessionsLeft: 2, low: 1 });
        expect(rows.omar).toMatchObject({ sessions: 2, packages: 1, revenue: 5000, activeClients: 1, sessionsLeft: 5, low: 0 });
        expect(rows.idle).toMatchObject({ sessions: 0, packages: 0, revenue: 0 });
    });

    it("keeps work with no coach or a former coach, so totals are complete", () => {
        const report = build();
        expect(byId(report).none).toMatchObject({ name: null, sessions: 1, activeClients: 1 });
        expect(byId(report).left).toMatchObject({ name: "Former", sessions: 1, activeClients: 0 });
        expect(report.totals).toMatchObject({ sessions: 6, packages: 2, revenue: 7000, activeClients: 3, sessionsLeft: 11 });
        expect(report.clients.map((c) => [c.name, c.coachName])).toEqual([["Ali", "Omar"], ["Basma", "Sara"], ["Chadi", null]]);
    });

    it("shows only the branch's coaches when a branch is selected", () => {
        const report = build({ coaches: coaches.slice(0, 1), onlyListed: true });
        expect(report.coaches.map((row) => row.id)).toEqual(["sara"]);
        expect(report.totals).toMatchObject({ sessions: 2, revenue: 2000 });
        expect(report.clients.map((c) => c.name)).toEqual(["Basma"]);
    });

    it("lists one coach's sessions and sales, newest first", () => {
        const report = build({ coachId: "omar" });
        expect(report.sessions.map((s) => [s.name, s.count, s.at])).toEqual([["Ali", 1, day(-1)], ["Ali", 1, day(-2)]]);
        expect(report.packages).toMatchObject([{ name: "Ali", amount: 5000, sessions: 10 }]);
        expect(build().sessions).toEqual([]);
    });

    it("hides phones from a viewer whose phone access was removed", () => {
        const viewer = { id: "h", role: "Head Coach", featureAccess: { grants: [], revokes: ["view_phones"] } };
        expect(build().clients[0].phones).toBe("010");
        expect(build({ viewer }).clients[0].phones).toBe("hidden");
    });

    it("counts renewals, interest that became PT, and intro sessions that became PT", () => {
        const people = [
            // Ended in the period and renewed 10 days after the end: renewed. Sara.
            { _id: "r1", current_couch: "sara", pt_subscriptions: [
                pack({ startDate: day(-40), createdAt: day(-40), endDate: day(-8) }),
                pack({ startDate: day(2), createdAt: day(2), endDate: day(40) }),
            ] },
            // Ended in the period, nothing after; a fully refunded package is not due. Sara.
            { _id: "r2", current_couch: "sara", pt_subscriptions: [
                pack({ startDate: day(-40), createdAt: day(-40), endDate: day(-3) }),
                pack({ startDate: day(-40), createdAt: day(-40), endDate: day(-4), refundAmount: 5000 }),
            ] },
            // Ends after today: not due yet. Omar.
            { _id: "r3", current_couch: "omar", pt_subscriptions: [pack({ endDate: day(5) })] },
            // Asked for PT, then bought; the other asked and did not. Omar.
            { _id: "i1", current_couch: "omar", pt_subscriptions: [pack({ createdAt: day(-1), startDate: day(-1) })] },
            { _id: "i2", current_couch: "omar", pt_subscriptions: [] },
            // Membership with free PT in the period; first PT session by Sara, then paid PT. No current coach.
            { _id: "f1", current_couch: null, subscriptions: [{ startDate: day(-9), packageSnapshot: { free_pt_sessions: 2 } }],
                userlog: [log(-8, { coachId: "sara" })], pt_subscriptions: [pack({ createdAt: day(-2), startDate: day(-2) })] },
            // Free PT, never bought; a cancelled one does not count.
            { _id: "f2", current_couch: "omar", subscriptions: [{ startDate: day(-6), packageSnapshot: { free_pt_sessions: 1 } }] },
            { _id: "f3", current_couch: "omar", subscriptions: [{ startDate: day(-6), cancelled: true, packageSnapshot: { free_pt_sessions: 1 } }] },
        ];
        const interests = [{ memberId: "i1", createdAt: day(-3) }, { memberId: "i2", createdAt: day(-2) }];
        const rows = byId(build({ members: people, interests }));
        expect(rows.sara).toMatchObject({ renewDue: 2, renewed: 1, introMembers: 1, introConverted: 1 });
        expect(rows.omar).toMatchObject({ renewDue: 0, interested: 2, interestConverted: 1, introMembers: 1, introConverted: 0 });
    });
});
