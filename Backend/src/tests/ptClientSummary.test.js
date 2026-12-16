import { describe, it, expect } from "vitest";
import { createRequire } from "module";

const { ptClientSummary } = createRequire(import.meta.url)("../utils/ptClientSummary");

const now = new Date("2026-12-16T12:00:00.000Z");
const day = (offset) => new Date(now.getTime() + offset * 86400000);
const pt = (start, end, pricePaid = 5000) => ({ sessions: 10, startDate: day(start), endDate: day(end), pricePaid });
const pkg = (start, end) => ({ startDate: day(start), endDate: day(end), packageSnapshot: { free_pt_sessions: 4 } });
const member = (over) => ({ PT_sessions: 10, used_PT_sessions: 4, ...over });

describe("ptClientSummary", () => {
    it("skips members who never had PT", () => {
        expect(ptClientSummary({ PT_sessions: 0, subscriptions: [] }, now)).toBeNull();
    });

    it("tells paid PT from PT included in a package", () => {
        expect(ptClientSummary(member({ pt_subscriptions: [pt(-5, 20)] }), now)).toMatchObject({ status: "active", type: "paid" });
        expect(ptClientSummary(member({ pt_subscriptions: [pt(-5, 20, 0)] }), now).type).toBe("free");
        expect(ptClientSummary(member({ subscriptions: [pkg(-5, 20)] }), now)).toMatchObject({ status: "active", type: "free" });
    });

    it("is completed when every session is used, even after the period ended", () => {
        expect(ptClientSummary(member({ used_PT_sessions: 10, pt_subscriptions: [pt(-40, -5)] }), now).status).toBe("completed");
    });

    it("is expired when the period ended with sessions left, and still active on its last day", () => {
        expect(ptClientSummary(member({ pt_subscriptions: [pt(-40, -1)] }), now).status).toBe("expired");
        expect(ptClientSummary(member({ pt_subscriptions: [pt(-40, 0)] }), now).status).toBe("active");
        // A renewal replaces the old, ended period.
        expect(ptClientSummary(member({ pt_subscriptions: [pt(-40, -5), pt(-2, 28)] }), now).status).toBe("active");
    });

    it("uses the saved expiry when there is no purchase on record", () => {
        expect(ptClientSummary(member({ PT_sessions_expDate: day(-3) }), now)).toMatchObject({ status: "expired", type: null });
        expect(ptClientSummary(member({}), now)).toMatchObject({ status: "active", type: null, endDate: null });
    });

    it("flags active clients who run out soon, by sessions or by date", () => {
        const of = (over) => ptClientSummary(member(over), now);
        expect(of({ used_PT_sessions: 8, pt_subscriptions: [pt(-5, 20)] })).toMatchObject({ low: true, ending: false });
        expect(of({ used_PT_sessions: 7, pt_subscriptions: [pt(-5, 7)] })).toMatchObject({ low: false, ending: true });
        expect(of({ pt_subscriptions: [pt(-5, 8)] }).ending).toBe(false);
        expect(of({ used_PT_sessions: 10, pt_subscriptions: [pt(-5, 3)] })).toMatchObject({ status: "completed", low: false, ending: false });
        expect(of({ used_PT_sessions: 9, pt_subscriptions: [pt(-40, -1)] })).toMatchObject({ status: "expired", low: false, ending: false });
    });

    it("reports the latest PT session, ignoring gym check-ins", () => {
        const userlog = [
            { type: "pt-session", createdAt: day(-2) },
            { type: "pt-session", createdAt: day(-9) },
            { type: "check-in", createdAt: day(0) },
        ];
        expect(ptClientSummary(member({ userlog }), now).lastSessionAt).toEqual(day(-2));
        expect(ptClientSummary(member({}), now).lastSessionAt).toBeNull();
    });
});
