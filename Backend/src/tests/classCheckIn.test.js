import { describe, it, expect } from "vitest";
import mongoose from "mongoose";
import {
    evaluateClassEligibility,
    slotCheckInState,
    canManageSlotRoster,
    seatsTaken,
    pickScannedSlot,
    endFreezeOnCheckIn,
    resumeFrozenMember,
} from "../utils/classCheckIn";
import { findActiveSubscription } from "../utils/subscriptionUtils";

const oid = () => new mongoose.Types.ObjectId();
const DAY = 86400000;
const NOW = new Date("2026-12-09T18:05:00Z");

const sessionId = oid();
const otherSessionId = oid();
const categoryId = oid();
const branchA = oid();
const branchB = oid();
const coachId = oid();

function slot(overrides = {}) {
    return {
        _id: oid(),
        sessionId,
        locationId: branchA,
        coachIds: [coachId],
        startAt: new Date("2026-12-09T18:00:00Z"),
        endAt: new Date("2026-12-09T19:00:00Z"),
        capacity: 10,
        status: "scheduled",
        attendees: [],
        bookedCount: 0,
        ...overrides,
    };
}

function sub(overrides = {}) {
    const { snapshot, ...rest } = overrides;
    return {
        _id: oid(),
        startDate: new Date(NOW.getTime() - 5 * DAY),
        endDate: new Date(NOW.getTime() + 25 * DAY),
        subscriptionStatus: "active",
        sessionCreditsUsed: 0,
        packageSnapshot: {
            name: "Classes x8",
            opensSessionIds: [sessionId],
            sessionCredits: 8,
            ...(snapshot || {}),
        },
        ...rest,
    };
}

function member(subscriptions, overrides = {}) {
    return { _id: oid(), name: "Mona", status: "active", subscriptions, freeze: [], userlog: [], ...overrides };
}

const session = { _id: sessionId, name: "Hyrox", categoryId };

function verdict(m, s = slot(), extra = {}) {
    return evaluateClassEligibility({ member: m, slot: s, session, now: NOW, ...extra });
}

describe("class check-in eligibility", () => {
    it("lets in a member whose package opens this session at this branch", () => {
        const result = verdict(member([sub()]));
        expect(result.ok).toBe(true);
        expect(result.packageName).toBe("Classes x8");
        expect(result.creditsLeft).toBe(8);
    });

    it("accepts packages that open the session's category or all sessions", () => {
        expect(verdict(member([sub({ snapshot: { opensSessionIds: [], opensCategoryIds: [categoryId] } })])).ok).toBe(true);
        expect(verdict(member([sub({ snapshot: { opensSessionIds: [], opensAllSessions: true } })])).ok).toBe(true);
    });

    it("refuses a package that does not include this class", () => {
        const result = verdict(member([sub({ snapshot: { opensSessionIds: [otherSessionId] } })]));
        expect(result.code).toBe("NO_PACKAGE_FOR_CLASS");
    });

    it("refuses gym-only members", () => {
        const gymOnly = sub({ snapshot: { opensSessionIds: [], sessionCredits: 0, includesOpenGym: true } });
        expect(verdict(member([gymOnly])).code).toBe("NO_PACKAGE_FOR_CLASS");
    });

    it("tells expired and not-started packages apart", () => {
        const expired = sub({ startDate: new Date(NOW.getTime() - 40 * DAY), endDate: new Date(NOW.getTime() - DAY) });
        expect(verdict(member([expired])).code).toBe("PACKAGE_EXPIRED");
        const future = sub({ startDate: new Date(NOW.getTime() + DAY), endDate: new Date(NOW.getTime() + 30 * DAY) });
        expect(verdict(member([future])).code).toBe("PACKAGE_NOT_STARTED");
    });

    it("ignores refunded and cancelled packages", () => {
        expect(verdict(member([sub({ refunded: true })])).code).toBe("NO_PACKAGE_FOR_CLASS");
        expect(verdict(member([sub({ cancelled: true })])).code).toBe("NO_PACKAGE_FOR_CLASS");
    });

    it("refuses a package limited to another branch", () => {
        const limited = sub({ snapshot: { locationScope: "branches", eligibleLocationIds: [branchB] } });
        expect(verdict(member([limited])).code).toBe("PACKAGE_NOT_VALID_AT_BRANCH");
        const here = sub({ snapshot: { locationScope: "branches", eligibleLocationIds: [branchA] } });
        expect(verdict(member([here])).ok).toBe(true);
    });

    it("refuses when session credits are used up", () => {
        expect(verdict(member([sub({ sessionCreditsUsed: 8 })])).code).toBe("NO_SESSION_CREDITS");
        expect(verdict(member([sub({ sessionCreditsUsed: 8, subscriptionStatus: "completed" })])).code).toBe("NO_SESSION_CREDITS");
    });

    it("picks a package that still has credits when an older one ran out", () => {
        const spent = sub({ sessionCreditsUsed: 8 });
        const fresh = sub({ snapshot: { name: "Classes x12", sessionCredits: 12 } });
        const result = verdict(member([spent, fresh]));
        expect(result.ok).toBe(true);
        expect(result.packageName).toBe("Classes x12");
    });

    it("refuses blocked members", () => {
        const result = verdict(member([sub()], { isBlocked: true, restrictionType: "lock" }));
        expect(result.ok).toBe(false);
        expect(result.code).toMatch(/^CHECKIN_/);
    });

    it("lets in a paid drop-in without a package, but not twice or when blocked", () => {
        const m = member([]);
        expect(verdict(m)).toMatchObject({ ok: false, code: "NO_PACKAGE_FOR_CLASS" });
        expect(verdict(m, slot(), { paidDropIn: true })).toMatchObject({ ok: true, code: "PAID_DROP_IN" });
        expect(verdict(m, slot({ attendees: [{ memberId: m._id }] }), { paidDropIn: true })).toMatchObject({ code: "ALREADY_CHECKED_IN" });
        expect(verdict({ ...m, isBlocked: true }, slot(), { paidDropIn: true }).ok).toBe(false);
    });

    it("refuses a second check-in into the same class", () => {
        const m = member([sub()]);
        const s = slot({ attendees: [{ memberId: m._id }] });
        expect(verdict(m, s).code).toBe("ALREADY_CHECKED_IN");
    });

    it("refuses when the class is full, unless the member's own booking holds the seat", () => {
        const m = member([sub()]);
        const full = slot({ capacity: 2, attendees: [{ memberId: oid() }], bookedCount: 1 });
        expect(verdict(m, full).code).toBe("CLASS_FULL");
        expect(verdict(m, full, { hasOwnBooking: true }).ok).toBe(true);
        expect(seatsTaken(full)).toBe(2);
        expect(seatsTaken(full, { hasOwnBooking: true })).toBe(1);
    });

    it("flags that a frozen member's freeze will end", () => {
        expect(verdict(member([sub()], { status: "frozen" })).willEndFreeze).toBe(true);
    });
});

describe("class check-in access and window", () => {
    const coach = { id: String(coachId), role: "Coach" };
    const otherCoach = { id: String(oid()), role: "Coach" };
    const headCoach = { id: String(oid()), role: "Head Coach" };
    const desk = { id: String(oid()), role: "Receptionist" };

    it("limits a Coach to the classes they teach", () => {
        expect(canManageSlotRoster(coach, slot())).toBe(true);
        expect(canManageSlotRoster(otherCoach, slot())).toBe(false);
        expect(canManageSlotRoster(headCoach, slot())).toBe(true);
        expect(canManageSlotRoster(desk, slot())).toBe(true);
        expect(slotCheckInState(otherCoach, slot(), NOW).code).toBe("NOT_CLASS_COACH");
    });

    it("opens a coach's roster 30 minutes before the class and closes it 30 minutes after", () => {
        const s = slot();
        expect(slotCheckInState(coach, s, new Date("2026-12-09T17:20:00Z")).code).toBe("CLASS_CHECKIN_NOT_OPEN");
        expect(slotCheckInState(coach, s, new Date("2026-12-09T17:35:00Z")).ok).toBe(true);
        expect(slotCheckInState(coach, s, new Date("2026-12-09T19:25:00Z")).ok).toBe(true);
        expect(slotCheckInState(coach, s, new Date("2026-12-09T19:35:00Z")).code).toBe("CLASS_CHECKIN_CLOSED");
    });

    it("gives the desk a wider window", () => {
        const s = slot();
        expect(slotCheckInState(desk, s, new Date("2026-12-09T16:30:00Z")).ok).toBe(true);
        expect(slotCheckInState(desk, s, new Date("2026-12-09T15:30:00Z")).code).toBe("CLASS_CHECKIN_NOT_OPEN");
        expect(slotCheckInState(desk, s, new Date("2026-12-10T02:00:00Z")).code).toBe("CLASS_CHECKIN_CLOSED");
    });

    it("refuses cancelled classes", () => {
        expect(slotCheckInState(desk, slot({ status: "cancelled" }), NOW).code).toBe("CLASS_CANCELLED");
    });
});

describe("endFreezeOnCheckIn", () => {
    // Local midnight + 10h, so day counts do not depend on the test machine's time zone.
    const at = (y, m, d) => new Date(y, m - 1, d, 10);
    const frozenMember = (startDate, endDate) => ({
        status: "frozen",
        freeze: [{ startDate, endDate }],
        freezeDaysUsed: 30,
        userlog: [],
    });

    it("extends the subscription by the days actually frozen, not the days left", () => {
        // 30-day freeze from Jan 1; the member comes back on Jan 6 (5 days frozen).
        const member = frozenMember(new Date(2026, 0, 1), new Date(2026, 0, 31));
        const sub = { endDate: at(2026, 3, 1) };
        const out = endFreezeOnCheckIn(member, sub, oid(), at(2026, 1, 6), "check-in");

        expect(out.expired).toBe(false);
        expect(member.status).toBe("active");
        expect(sub.endDate.getTime()).toBe(at(2026, 3, 6).getTime());
        expect(member.freezeDaysUsed).toBe(5);
        expect(member.freeze[0].endedBy).toBeTruthy();
    });

    it("gives back frozen days even when the package ran out during the freeze", () => {
        // Package ended Jan 10, inside the Jan 1-31 freeze; back on Jan 26 (25 days frozen).
        const member = frozenMember(new Date(2026, 0, 1), new Date(2026, 0, 31));
        const sub = { endDate: at(2026, 1, 10) };
        const out = endFreezeOnCheckIn(member, sub, oid(), at(2026, 1, 26), "check-in");

        expect(out.expired).toBe(false);
        expect(sub.endDate.getTime()).toBe(at(2026, 2, 4).getTime());
    });
});

describe("resumeFrozenMember", () => {
    const at = (y, m, d) => new Date(y, m - 1, d, 10);

    it("lets a member whose package ran out mid-freeze check in, with the frozen days back", () => {
        // Package Dec 10 - Jan 10, frozen Jan 1-31; back at the desk on Jan 26.
        const sub = {
            startDate: at(2025, 12, 10),
            endDate: at(2026, 1, 10),
            subscriptionStatus: "expired", // stamped by an earlier save during the freeze
        };
        const member = {
            status: "frozen",
            freeze: [{ startDate: new Date(2026, 0, 1), endDate: new Date(2026, 0, 31) }],
            subscriptions: [sub],
            userlog: [],
        };
        const now = at(2026, 1, 26);
        // Before the fix the desk found no active package here.
        expect(findActiveSubscription([{ ...sub }], now)).toBeNull();

        const out = resumeFrozenMember(member, oid(), now);

        expect(out.expired).toBe(false);
        expect(member.status).toBe("active");
        expect(sub.endDate.getTime()).toBe(at(2026, 2, 4).getTime());
        expect(sub.subscriptionStatus).toBe("active");
        expect(findActiveSubscription(member.subscriptions, now)).toBe(sub);
    });

    it("leaves members who are not frozen untouched", () => {
        const sub = { startDate: at(2026, 1, 1), endDate: at(2026, 1, 10) };
        const member = { status: "expired", freeze: [], subscriptions: [sub], userlog: [] };
        expect(resumeFrozenMember(member, oid(), at(2026, 1, 26))).toEqual({ expired: false });
        expect(member.status).toBe("expired");
        expect(sub.endDate.getTime()).toBe(at(2026, 1, 10).getTime());
    });
});

describe("which class a scanned class code means", () => {
    const me = oid();
    const at = (hhmm) => new Date(`2026-12-09T${hhmm}:00Z`);
    const six = slot({ startAt: at("18:00"), endAt: at("19:00") });
    const seven = slot({ startAt: at("19:00"), endAt: at("20:00") });
    const attended = (s) => ({ ...s, attendees: [{ memberId: me }] });
    const pick = (slots, now, extra = {}) => pickScannedSlot({ slots, memberId: me, now: at(now), ...extra });

    it("takes the class starting closest to now", () => {
        expect(pick([six, seven], "18:10").slot).toBe(six);
        expect(pick([six, seven], "18:50").slot).toBe(seven);
    });

    it("prefers the class they booked", () => {
        expect(pick([six, seven], "18:35", { bookedIds: new Set([String(six._id)]) }).slot).toBe(six);
        expect(pick([attended(six), seven], "18:50", { bookedIds: new Set([String(seven._id)]) }).slot).toBe(seven);
    });

    it("does not move a second scan on to the next class while theirs is running", () => {
        const mine = attended(six);
        expect(pick([mine, seven], "18:50").slot).toBe(mine);
        expect(pick([mine, seven], "19:05").slot).toBe(seven);
    });

    it("won't guess between branches, unless the package or a booking settles it", () => {
        const other = slot({ locationId: branchB });
        expect(pick([six, other], "18:00")).toEqual({ ambiguous: true });
        expect(pick([six, other], "18:00", { usable: (s) => s.locationId === branchB }).slot).toBe(other);
        expect(pick([six, other], "18:00", { bookedIds: new Set([String(other._id)]) }).slot).toBe(other);
    });
});
