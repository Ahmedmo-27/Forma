import { createRequire } from "node:module";
import { afterEach, describe, expect, it, vi } from "vitest";

const require = createRequire(import.meta.url);
const { loadPayments, loadWaitlist, unpaidRows, birthFields } = require("./botData");
const Member = require("../models/Member");
const DropIn = require("../models/DropIn");
const Sale = require("../models/Sale");
const WaitlistEntry = require("../models/WaitlistEntry");
const Session = require("../models/Session");
const Location = require("../models/Location");

const NOW = new Date("2026-12-15T10:00:00Z");
const at = (day) => new Date(`${day}T10:00:00Z`);
const plan = (over) => ({ mode: "installments", status: "active", balanceDue: 1500, installments: [
    { agreedAmount: 500, paidAmount: 500, status: "paid", dueAt: at("2026-11-01") },
    { agreedAmount: 1000, paidAmount: 250, status: "partial", dueAt: at("2026-12-01") },
    { agreedAmount: 750, paidAmount: 0, status: "pending", dueAt: at("2027-01-01") },
], ...over });

describe("bot: unpaid amounts", () => {
    it("lists each amount due, and adds up to the balance on the member's profile", () => {
        const rows = unpaidRows({ paymentPlan: plan() }, NOW);
        expect(rows.map(({ owed, late }) => [owed, late])).toEqual([[750, true], [750, false]]);
        // Installments edited after the sale no longer add up to the balance.
        for (const balanceDue of [1000, 1800]) expect(unpaidRows({ paymentPlan: plan({ balanceDue }) }, NOW).reduce((sum, row) => sum + row.owed, 0)).toBe(balanceDue);
        expect(unpaidRows({ paymentPlan: { mode: "deposit", status: "active", balanceDue: 400, deposit: { settleBy: at("2026-12-10") } } }, NOW)).toEqual([{ owed: 400, due: at("2026-12-10"), late: true }]);
    });

    it("leaves out packages that are paid, waived, refunded or cancelled", () => {
        for (const sub of [{}, { paymentPlan: plan({ status: "settled" }) }, { paymentPlan: plan({ status: "waived" }) }, { paymentPlan: plan({ status: "cancelled" }) }, { paymentPlan: plan({ mode: "full" }) },
            { paymentPlan: plan(), refunded: true }, { paymentPlan: plan(), refundAmount: 10 }, { paymentPlan: plan(), cancelled: true }, { paymentPlan: plan(), subscriptionStatus: "cancelled" }]) expect(unpaidRows(sub, NOW)).toEqual([]);
    });
});

describe("bot: birthdays and ages", () => {
    const born = (day) => new Date(`${day}T00:00:00Z`);
    const birthday = (day, today, from) => birthFields(born(day), today, from).birthday;

    it("takes the first birthday from the asked date on, also over new year", () => {
        expect(birthday("1990-12-30", "2026-12-28")).toBe("2026-12-30");
        expect(birthday("1990-01-02", "2026-12-28")).toBe("2027-01-02");
        expect(birthday("1990-12-03", "2026-12-28", "2026-12-01")).toBe("2026-12-03");
        expect(birthday("2000-02-29", "2026-12-28")).toBe("2027-02-28");
        expect(birthday("2000-02-29", "2027-12-28")).toBe("2028-02-29");
    });

    it("turns the age on the birthday, and leaves out impossible dates", () => {
        expect(birthFields(born("2008-12-16"), "2026-12-15")).toMatchObject({ age: 17, agegroup: "under 18" });
        expect(birthFields(born("2008-12-16"), "2026-12-16")).toMatchObject({ age: 18, agegroup: "18-24" });
        expect(birthFields(born("1926-12-16"), "2026-12-16")).toMatchObject({ age: 100, agegroup: "55+" });
        for (const day of ["1900-01-01", "2030-01-01"]) expect(birthFields(born(day), "2026-12-16")).toEqual({ age: null, agegroup: "", birthday: "" });
        expect(birthFields(null, "2026-12-16").birthday).toBe("");
    });
});

describe("bot: payments", () => {
    afterEach(() => vi.restoreAllMocks());

    it("counts each payment once, on its own day and by its own method", async () => {
        const found = (rows) => {
            const query = { select: () => query, populate: () => query, maxTimeMS: () => query, lean: async () => rows };
            return query;
        };
        const pay = (day, amount, method) => ({ at: at(day), amount, method });
        vi.spyOn(Member, "find").mockReturnValue(found([{ _id: "m1", name: "Mona", pt_subscriptions: [{ sessions: 10, pricePaid: 900, createdAt: at("2026-12-03") }], subscriptions: [
            { startDate: at("2026-12-02"), pricePaid: 3000, refundAmount: 100, paymentPlan: { payments: [pay("2026-11-20", 1000, "visa"), pay("2026-12-02", 1500, "instapay_bank_transfer"), pay("2026-12-04", 500, "transfer"), pay("2026-12-05", 0, "other")] } },
            { startDate: at("2026-12-01"), pricePaid: 700 }, // sold before payments were recorded
            { startDate: at("2026-12-01"), pricePaid: 0 }, // the partner of a shared package
        ] }]));
        vi.spyOn(DropIn, "find").mockReturnValue(found([{ kind: "open_gym", amount: 100, guestName: "Guest", paymentMethod: "cash", createdAt: at("2026-12-06") }]));
        const sales = vi.spyOn(Sale, "find").mockReturnValue(found([{ total: 80, refundedTotal: 30, paymentMethod: "card", createdAt: at("2026-12-07") }]));
        const req = (role) => ({ user: { role, id: "u" }, tenant: {}, planFeatures: ["accounting", "retail"], locationScope: { mode: "unrestricted" } });
        const rows = await loadPayments(req("Owner"), { from: "2026-12-01", to: "2026-12-15" });
        expect(rows.map(({ kind, payment, money, date }) => [kind, payment, money, date])).toEqual([
            ["package", "instapay", 1500, "2026-12-02"], ["package", "instapay", 500, "2026-12-04"], ["package", "unknown", 700, "2026-12-01"],
            ["pt pack", "unknown", 900, "2026-12-03"], ["gym drop-in", "cash", 100, "2026-12-06"], ["shop", "card", 50, "2026-12-07"],
        ]);
        sales.mockClear();
        expect((await loadPayments(req("Sales Manager"), { from: "2026-12-01", to: "2026-12-15" })).some(({ kind }) => kind === "shop")).toBe(false);
        expect(sales).not.toHaveBeenCalled();
    });
});

describe("bot: waitlists", () => {
    afterEach(() => vi.restoreAllMocks());

    it("reads open places in classes that have not started, in the branch picked", async () => {
        const found = (rows) => {
            const query = { select: () => query, maxTimeMS: () => query, lean: async () => rows };
            return query;
        };
        const find = vi.spyOn(WaitlistEntry, "find").mockReturnValue(found([
            { sessionId: "s1", memberId: "m1", memberName: "Mona", locationId: "b1", status: "WAITING", startAt: at("2026-12-16") },
            { sessionId: "s1", memberId: "m2", memberName: "Ali", locationId: "b1", status: "NOTIFIED", startAt: at("2026-12-16") },
        ]));
        vi.spyOn(Session, "find").mockReturnValue(found([{ _id: "s1", name: "Yoga" }]));
        vi.spyOn(Location, "find").mockReturnValue(found([{ _id: "b1", name: "Maadi" }]));
        const rows = await loadWaitlist({ user: { role: "Owner" }, tenant: {}, locationFilter: { locationId: "b1" } });
        expect(rows.map(({ class: name, member, branch, status, date, hour }) => [name, member, branch, status, date, hour])).toEqual([["Yoga", "Mona", "Maadi", "waiting", "2026-12-16", 12], ["Yoga", "Ali", "Maadi", "held", "2026-12-16", 12]]);
        expect(find.mock.calls[0][0]).toMatchObject({ locationId: "b1", status: { $in: ["WAITING", "NOTIFIED"] }, startAt: { $gt: expect.any(Date) } });
    });
});
