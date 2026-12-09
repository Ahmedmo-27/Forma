import { describe, expect, it } from "vitest";
import {
    checkInChoiceKeys,
    checkInOptions,
    normalizeCheckInType,
    ptSessionsLeft,
} from "./checkInOptions";

const NOW = new Date(2026, 10, 20, 12, 0, 0);
const DAY_START = new Date(2026, 10, 20, 0, 0, 0);

function sub(start, end, extra = {}) {
    return {
        startDate: start,
        endDate: end,
        pricePaid: 1000,
        packageSnapshot: { activityType: "gym", name: "Gym", duration: "1 month", price: 1000 },
        ...extra,
    };
}

function member(extra = {}) {
    return {
        isMember: true,
        isBlocked: false,
        status: "active",
        subscriptions: [sub(new Date(2026, 9, 1), new Date(2026, 11, 1))],
        couch_subscription_status: null,
        PT_sessions: 0,
        used_PT_sessions: 0,
        ...extra,
    };
}

const pt = (extra = {}) => ({
    couch_subscription_status: "active",
    PT_sessions: 10,
    used_PT_sessions: 4,
    PT_sessions_expDate: new Date(2027, 0, 1),
    ...extra,
});

describe("normalizeCheckInType", () => {
    it("accepts membership activities and pt in any case and rejects the rest", () => {
        expect(normalizeCheckInType("gym")).toBe("gym");
        expect(normalizeCheckInType(" CrossFit ")).toBe("crossfit");
        expect(normalizeCheckInType(" PT ")).toBe("pt");
        expect(normalizeCheckInType("other")).toBeNull();
        expect(normalizeCheckInType(undefined)).toBeNull();
        expect(normalizeCheckInType("")).toBeNull();
    });
});

describe("checkInOptions", () => {
    it("offers only the gym for a regular member", () => {
        const options = checkInOptions(member(), { now: NOW, dayStart: DAY_START });
        expect(options).toMatchObject({ gym: true, pt: false });
        expect(options.packages).toEqual([
            expect.objectContaining({ activityType: "gym", packageName: "Gym" }),
        ]);
        expect(checkInChoiceKeys(options)).toEqual(["gym"]);
    });

    it("offers both when a member has an active gym package and PT sessions left", () => {
        const options = checkInOptions(member(pt()), { now: NOW, dayStart: DAY_START });
        expect(options).toMatchObject({ gym: true, pt: true, ptSessionsLeft: 6 });
        expect(checkInChoiceKeys(options)).toEqual(["gym", "pt"]);
    });

    it("lists every active membership category plus PT when both apply", () => {
        const options = checkInOptions(member(pt({
            subscriptions: [
                sub(new Date(2026, 9, 1), new Date(2026, 11, 1)),
                sub(new Date(2026, 9, 1), new Date(2026, 11, 1), {
                    packageSnapshot: { activityType: "crossfit", name: "CF", duration: "1 month", price: 800 },
                }),
            ],
        })), { now: NOW, dayStart: DAY_START });

        expect(options.packages.map((pkg) => pkg.activityType).sort()).toEqual(["crossfit", "gym"]);
        expect(checkInChoiceKeys(options)).toEqual(["gym", "crossfit", "pt"]);
    });

    it("offers only PT when the gym package has ended", () => {
        const expired = member(pt({ subscriptions: [sub(new Date(2026, 0, 1), new Date(2026, 1, 1))] }));
        expect(checkInOptions(expired, { now: NOW, dayStart: DAY_START })).toMatchObject({ gym: false, pt: true });
    });

    it("ignores refunded and cancelled gym packages", () => {
        const refunded = member(pt({ subscriptions: [sub(new Date(2026, 9, 1), new Date(2026, 11, 1), { refunded: true })] }));
        const cancelled = member(pt({ subscriptions: [sub(new Date(2026, 9, 1), new Date(2026, 11, 1), { cancelled: true })] }));
        expect(checkInOptions(refunded, { now: NOW, dayStart: DAY_START }).gym).toBe(false);
        expect(checkInOptions(cancelled, { now: NOW, dayStart: DAY_START }).gym).toBe(false);
    });

    it("drops PT when no sessions are left, the coach status is not active, or the pack expired", () => {
        expect(checkInOptions(member(pt({ used_PT_sessions: 10 })), { now: NOW, dayStart: DAY_START }).pt).toBe(false);
        expect(checkInOptions(member(pt({ couch_subscription_status: "expired" })), { now: NOW, dayStart: DAY_START }).pt).toBe(false);
        const expired = member(pt({ PT_sessions_expDate: new Date(2026, 10, 19) }));
        expect(checkInOptions(expired, { now: NOW, dayStart: DAY_START })).toMatchObject({ pt: false, ptExpired: true });
    });

    it("keeps PT valid through its last day", () => {
        const lastDay = member(pt({ PT_sessions_expDate: new Date(2026, 10, 20, 9, 0, 0) }));
        expect(checkInOptions(lastDay, { now: NOW, dayStart: DAY_START }).pt).toBe(true);
    });

    it("turns PT off when the plan does not include PT tracking", () => {
        const options = checkInOptions(member(pt()), { now: NOW, dayStart: DAY_START, ptEnabled: false });
        expect(options).toMatchObject({ gym: true, pt: false });
    });

    it("offers nothing to a blocked member or a guest", () => {
        expect(checkInOptions(member(pt({ isBlocked: true })), { now: NOW, dayStart: DAY_START })).toMatchObject({ gym: false, pt: false });
        expect(checkInOptions(member({ isMember: false, subscriptions: [] }), { now: NOW, dayStart: DAY_START }).gym).toBe(false);
    });

    it("includes session progress for session-based membership packages", () => {
        const options = checkInOptions(member({
            subscriptions: [sub(new Date(2026, 9, 1), new Date(2026, 11, 1), {
                sessionsUsed: 4,
                packageSnapshot: {
                    activityType: "gym",
                    name: "10 Pack",
                    duration: "1 month",
                    price: 500,
                    accessType: "sessions",
                    sessionLimit: 10,
                },
            })],
        }), { now: NOW, dayStart: DAY_START });

        expect(options.packages[0]).toMatchObject({
            activityType: "gym",
            packageName: "10 Pack",
            accessType: "sessions",
            sessionLimit: 10,
            sessionsUsed: 4,
            sessionsLeft: 6,
        });
    });

    it("hides exhausted session packages from check-in choices", () => {
        const options = checkInOptions(member({
            subscriptions: [sub(new Date(2026, 9, 1), new Date(2026, 11, 1), {
                sessionsUsed: 10,
                packageSnapshot: {
                    activityType: "gym",
                    name: "10 Pack",
                    duration: "1 month",
                    price: 500,
                    accessType: "sessions",
                    sessionLimit: 10,
                },
            })],
        }), { now: NOW, dayStart: DAY_START });

        expect(options.gym).toBe(false);
        expect(options.packages).toEqual([]);
    });

    it("counts remaining sessions without going negative", () => {
        expect(ptSessionsLeft({ PT_sessions: 3, used_PT_sessions: 5 })).toBe(0);
        expect(ptSessionsLeft({})).toBe(0);
    });

    it("hides session choices when sessionsEnabled is false (gym-only tenant)", () => {
        const withSessions = member({
            subscriptions: [sub(new Date(2026, 9, 1), new Date(2026, 11, 1), {
                packageSnapshot: {
                    activityType: "gym",
                    name: "Studio 8",
                    duration: "1 month",
                    price: 900,
                    includesOpenGym: false,
                    opensCategoryIds: ["studio"],
                    sessionCredits: 8,
                },
                sessionCreditsUsed: 0,
            })],
        });
        const disabled = checkInOptions(withSessions, {
            now: NOW,
            dayStart: DAY_START,
            sessionsEnabled: false,
        });
        expect(disabled.session).toBe(false);
        expect(disabled.sessionPackages).toEqual([]);
        expect(checkInChoiceKeys(disabled)).toEqual([]);
    });

    it("offers session check-in for category packages when the gym type has sessions", () => {
        const withSessions = member({
            subscriptions: [sub(new Date(2026, 9, 1), new Date(2026, 11, 1), {
                packageSnapshot: {
                    activityType: "gym",
                    name: "Studio 8",
                    duration: "1 month",
                    price: 900,
                    includesOpenGym: false,
                    opensCategoryIds: ["studio"],
                    sessionCredits: 8,
                },
                sessionCreditsUsed: 2,
            })],
        });
        const options = checkInOptions(withSessions, {
            now: NOW,
            dayStart: DAY_START,
            sessionsEnabled: true,
        });
        expect(options.session).toBe(true);
        expect(options.gym).toBe(false);
        expect(options.sessionPackages[0]).toMatchObject({
            packageName: "Studio 8",
            opensCategoryIds: ["studio"],
            sessionCredits: 8,
            sessionCreditsLeft: 6,
        });
        expect(checkInChoiceKeys(options)).toEqual(["session"]);
    });

    it("offers session check-in for all-access Ultimate packages without burning a finite pool", () => {
        const ultimate = member({
            subscriptions: [sub(new Date(2026, 9, 1), new Date(2026, 11, 1), {
                packageSnapshot: {
                    activityType: "gym",
                    name: "Ultimate",
                    duration: "1 month",
                    price: 5000,
                    includesOpenGym: true,
                    opensAllSessions: true,
                    sessionCredits: 10000,
                },
                sessionCreditsUsed: 40,
            })],
        });
        const options = checkInOptions(ultimate, {
            now: NOW,
            dayStart: DAY_START,
            sessionsEnabled: true,
        });
        expect(options).toMatchObject({ gym: true, session: true });
        expect(options.sessionPackages[0]).toMatchObject({
            opensAllSessions: true,
            unlimitedSessions: true,
            sessionCredits: null,
            sessionCreditsLeft: null,
        });
        expect(checkInChoiceKeys(options)).toEqual(["gym", "session"]);
    });

    it("does not offer session when credits are exhausted on a finite pool", () => {
        const exhausted = member({
            subscriptions: [sub(new Date(2026, 9, 1), new Date(2026, 11, 1), {
                packageSnapshot: {
                    activityType: "gym",
                    name: "Studio 8",
                    duration: "1 month",
                    price: 900,
                    includesOpenGym: true,
                    opensSessionIds: ["c1"],
                    sessionCredits: 2,
                },
                sessionCreditsUsed: 2,
            })],
        });
        const options = checkInOptions(exhausted, {
            now: NOW,
            dayStart: DAY_START,
            sessionsEnabled: true,
        });
        expect(options.gym).toBe(true);
        expect(options.session).toBe(false);
        expect(options.sessionPackages).toEqual([]);
    });
});

describe("checkInOptions — package branches", () => {
    const branchA = "aaaaaaaaaaaaaaaaaaaaaaaa";
    const branchB = "bbbbbbbbbbbbbbbbbbbbbbbb";
    const branchOnly = (ids) => sub(new Date(2026, 9, 1), new Date(2026, 11, 1), {
        packageSnapshot: {
            activityType: "gym",
            name: "Branch A only",
            duration: "1 month",
            price: 1000,
            locationScope: "branches",
            eligibleLocationIds: ids,
        },
    });

    it("offers a branch-limited package only at its branches", () => {
        const m = member({ subscriptions: [branchOnly([branchA])] });
        expect(checkInOptions(m, { now: NOW, dayStart: DAY_START, locationId: branchA }).gym).toBe(true);
        expect(checkInOptions(m, { now: NOW, dayStart: DAY_START, locationId: branchB }).gym).toBe(false);
    });

    it("never blocks an all-branch package, or any package when no desk branch is set", () => {
        expect(checkInOptions(member(), { now: NOW, dayStart: DAY_START, locationId: branchB }).gym).toBe(true);
        const m = member({ subscriptions: [branchOnly([branchA])] });
        expect(checkInOptions(m, { now: NOW, dayStart: DAY_START }).gym).toBe(true);
    });
});
