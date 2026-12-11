import { describe, it, expect } from "vitest";
import { canCoachMember, assertCoachAccess, activePtSubscription, latestPtSubscription, ptPeriods } from "../utils/coachingAccess";

const COACH_A = "64b0000000000000000000a1";
const COACH_B = "64b0000000000000000000b2";
const NOW = new Date("2026-12-10T12:00:00");

const pt = (start, end, extra = {}) => ({ startDate: new Date(start), endDate: new Date(end), sessions: 12, durationMonths: 1, ...extra });
const activeMember = { current_couch: COACH_A, pt_subscriptions: [pt("2026-12-01", "2026-12-31")] };
const expiredMember = { current_couch: COACH_A, pt_subscriptions: [pt("2026-10-01", "2026-10-31")] };
const user = (id, role) => ({ id, role });

describe("canCoachMember: the role matrix", () => {
    const cases = [
        // [who, member, view, edit, visibility, reason]
        ["assigned coach, active PT", user(COACH_A, "Coach"), activeMember, true, true, true, null],
        ["assigned coach, PT expired", user(COACH_A, "Coach"), expiredMember, true, false, true, "no_active_pt"],
        ["other coach", user(COACH_B, "Coach"), activeMember, false, false, false, "not_assigned_coach"],
        ["head coach, not assigned, active PT", user(COACH_B, "Head Coach"), activeMember, true, true, true, null],
        ["head coach, PT expired (may still edit)", user(COACH_B, "Head Coach"), expiredMember, true, true, true, null],
        ["owner", user(COACH_B, "Owner"), activeMember, true, false, false, "view_only_role"],
        ["general manager", user(COACH_B, "General Manager"), activeMember, true, false, false, "view_only_role"],
        ["receptionist", user(COACH_B, "Receptionist"), activeMember, false, false, false, "not_coaching_role"],
        ["sales", user(COACH_B, "Sales"), activeMember, false, false, false, "not_coaching_role"],
        ["accountant", user(COACH_B, "Accountant"), activeMember, false, false, false, "not_coaching_role"],
    ];
    for (const [label, who, member, view, edit, visibility, reason] of cases) {
        it(label, () => {
            const access = canCoachMember(who, member, { now: NOW });
            expect(access).toMatchObject({ canView: view, canEdit: edit, canToggleVisibility: visibility, reason });
        });
    }
});

describe("canCoachMember: details", () => {
    it("accepts a populated current_couch and a user with _id", () => {
        const member = { ...activeMember, current_couch: { _id: COACH_A, name: "A" } };
        expect(canCoachMember({ _id: COACH_A, role: "Coach" }, member, { now: NOW }).canEdit).toBe(true);
    });

    it("lets the gym setting lift the active PT rule for editing", () => {
        const access = canCoachMember(user(COACH_A, "Coach"), expiredMember, { now: NOW, allowWithoutActivePt: true });
        expect(access).toMatchObject({ canEdit: true, reason: null });
    });

    it("never gives a member with no coach to an ordinary coach", () => {
        const member = { current_couch: null, pt_subscriptions: activeMember.pt_subscriptions };
        expect(canCoachMember(user(COACH_A, "Coach"), member, { now: NOW }).canView).toBe(false);
    });

    it("returns the active PT period", () => {
        expect(canCoachMember(user(COACH_A, "Coach"), activeMember, { now: NOW }).activePt).toMatchObject(activeMember.pt_subscriptions[0]);
    });
});

describe("activePtSubscription", () => {
    it("counts the whole end day and the start day", () => {
        const member = { pt_subscriptions: [pt("2026-12-10T18:00:00", "2026-12-10T00:00:00")] };
        expect(activePtSubscription(member, new Date("2026-12-10T23:30:00"))).not.toBeNull();
        expect(activePtSubscription(member, new Date("2026-12-11T00:30:00"))).toBeNull();
    });

    it("ignores refunded and future periods", () => {
        const member = { pt_subscriptions: [pt("2026-12-01", "2026-12-31", { refunded: true }), pt("2027-01-01", "2027-01-31")] };
        expect(activePtSubscription(member, NOW)).toBeNull();
    });

    it("picks the period that ends last when an early renewal overlaps", () => {
        const renewal = pt("2026-12-05", "2027-01-31");
        const member = { pt_subscriptions: [pt("2026-11-15", "2026-12-14"), renewal] };
        expect(activePtSubscription(member, NOW)).toMatchObject(renewal);
    });

    it("handles a member without PT", () => {
        expect(activePtSubscription({}, NOW)).toBeNull();
        expect(activePtSubscription(null, NOW)).toBeNull();
    });
});

describe("latestPtSubscription", () => {
    it("returns the most recent period that has started, even if it ended", () => {
        const latest = pt("2026-10-01", "2026-10-31");
        expect(latestPtSubscription({ pt_subscriptions: [pt("2026-08-01", "2026-08-31"), latest, pt("2027-02-01", "2027-02-28")] }, NOW)).toMatchObject(latest);
    });
});

describe("assertCoachAccess", () => {
    it("returns the access result when allowed", () => {
        expect(assertCoachAccess(user(COACH_A, "Coach"), activeMember, "edit", { now: NOW }).canEdit).toBe(true);
    });

    it("throws 403 with a code naming the reason", () => {
        const call = (who, member, action) => {
            try {
                assertCoachAccess(who, member, action, { now: NOW });
                return null;
            } catch (err) {
                return { status: err.status, code: err.code };
            }
        };
        expect(call(user(COACH_B, "Coach"), activeMember, "view")).toEqual({ status: 403, code: "COACHING_NOT_ASSIGNED_COACH" });
        expect(call(user(COACH_A, "Coach"), expiredMember, "edit")).toEqual({ status: 403, code: "COACHING_NO_ACTIVE_PT" });
        expect(call(user(COACH_A, "Coach"), expiredMember, "visibility")).toBeNull();
        expect(call(user(COACH_B, "Owner"), activeMember, "edit")).toEqual({ status: 403, code: "COACHING_VIEW_ONLY_ROLE" });
        expect(call(user(COACH_B, "Owner"), activeMember, "visibility")).toEqual({ status: 403, code: "COACHING_VIEW_ONLY_ROLE" });
    });

    it("refuses an unknown action as a programming error", () => {
        expect(() => assertCoachAccess(user(COACH_A, "Coach"), activeMember, "delete")).toThrow(/Unknown coaching action/);
    });
});

describe("PT from a package with PT sessions", () => {
    const membership = (start, end, ptSessions, extra = {}) => ({
        _id: "sub1", startDate: new Date(start), endDate: new Date(end), packageSnapshot: { name: "Gold + PT", free_pt_sessions: ptSessions }, ...extra,
    });

    it("counts an active membership whose package includes PT sessions as the active PT period", () => {
        const member = { current_couch: COACH_A, pt_subscriptions: [], subscriptions: [membership("2026-12-01", "2027-01-01", 4)] };
        expect(activePtSubscription(member, NOW)).toMatchObject({ source: "package", sessions: 4, packageName: "Gold + PT" });
        expect(canCoachMember(user(COACH_A, "Coach"), member, { now: NOW })).toMatchObject({ canEdit: true, reason: null });
    });

    it("ignores packages without PT sessions and refunded, cancelled or completed memberships", () => {
        for (const sub of [
            membership("2026-12-01", "2027-01-01", 0),
            membership("2026-12-01", "2027-01-01", 4, { refundAmount: 50 }),
            membership("2026-12-01", "2027-01-01", 4, { subscriptionStatus: "cancelled" }),
            membership("2026-12-01", "2027-01-01", 4, { subscriptionStatus: "completed" }),
        ]) {
            const member = { current_couch: COACH_A, pt_subscriptions: [], subscriptions: [sub] };
            expect(activePtSubscription(member, NOW)).toBeNull();
        }
    });

    it("picks whichever period ends last when a PT purchase and a package with PT overlap", () => {
        const member = {
            pt_subscriptions: [pt("2026-12-01", "2026-12-20")],
            subscriptions: [membership("2026-11-15", "2027-02-15", 8)],
        };
        expect(activePtSubscription(member, NOW).source).toBe("package");
        expect(ptPeriods(member).map((p) => p.source)).toEqual(["package", "pt"]);
        expect(latestPtSubscription(member, NOW).source).toBe("pt");
    });
});
