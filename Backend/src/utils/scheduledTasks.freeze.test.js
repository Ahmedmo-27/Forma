import { createRequire } from "node:module";
import { afterEach, describe, expect, it, vi } from "vitest";

const require = createRequire(import.meta.url);
const Member = require("../models/Member");
const { processExpiryCycles, processFreezeCycles } = require("./scheduledTasks");

const DAY = 86400000;

/** Member.find stand-in: frozen members for the unfreeze pass, `starting` for the start pass. */
function mockFind(frozen = [], starting = []) {
    const calls = [];
    vi.spyOn(Member, "find").mockImplementation((query) => {
        calls.push(query);
        if (query.status === "frozen") return { select: vi.fn().mockResolvedValue(frozen) };
        const select = vi.fn().mockResolvedValue(starting);
        calls.select = select;
        return { select };
    });
    return calls;
}

function frozenMember({ freezeStart, freezeEnd, subscriptions }) {
    return {
        status: "frozen",
        freeze: [{ startDate: freezeStart, endDate: freezeEnd }],
        subscriptions,
        userlog: [],
        save: vi.fn().mockResolvedValue(),
    };
}

describe("expiry and freeze jobs", () => {
    afterEach(() => vi.restoreAllMocks());

    it("never expires a frozen member: only active ⇄ expired move, by any covering package", async () => {
        const calls = [];
        vi.spyOn(Member, "updateMany").mockImplementation((filter, update) => {
            calls.push({ filter, update });
            return Promise.resolve({ modifiedCount: 0 });
        });
        await processExpiryCycles();
        expect(calls.map((c) => [c.filter.status, c.update.$set.status])).toEqual([
            ["active", "expired"],
            ["expired", "active"],
        ]);
        // Coverage is checked on every package, not only the last array element.
        expect(calls[0].filter.subscriptions.$not.$elemMatch.endDate.$gt).toBeInstanceOf(Date);
        expect(calls[1].filter.subscriptions.$elemMatch.startDate.$lte).toBeInstanceOf(Date);
    });

    it("on freeze end, reactivates the member and extends the subscription by the frozen days", async () => {
        const now = Date.now();
        const freezeStart = new Date(now - 30 * DAY);
        const freezeEnd = new Date(now - DAY);
        // The package ran out during the freeze (day 10 of 29), and a save stamped it expired.
        const sub = { startDate: new Date(now - 40 * DAY), endDate: new Date(freezeStart.getTime() + 10 * DAY), subscriptionStatus: "expired" };
        const member = frozenMember({ freezeStart, freezeEnd, subscriptions: [sub] });
        mockFind([member]);

        await processFreezeCycles();

        expect(member.status).toBe("active");
        expect(sub.endDate.getTime()).toBe(freezeStart.getTime() + 10 * DAY + 29 * DAY);
        expect(sub.subscriptionStatus).toBe("active");
        expect(member.save).toHaveBeenCalled();
    });

    it("extends the package that was frozen, not one bought later", async () => {
        const now = Date.now();
        const freezeStart = new Date(now - 10 * DAY);
        const freezeEnd = new Date(now - DAY);
        const frozenSub = { startDate: new Date(now - 20 * DAY), endDate: new Date(now + 20 * DAY) };
        const laterSub = { startDate: new Date(now + 20 * DAY), endDate: new Date(now + 50 * DAY) };
        const member = frozenMember({ freezeStart, freezeEnd, subscriptions: [frozenSub, laterSub] });
        mockFind([member]);

        await processFreezeCycles();

        expect(frozenSub.endDate.getTime()).toBe(now + 20 * DAY + 9 * DAY);
        expect(laterSub.endDate.getTime()).toBe(now + 50 * DAY);
    });

    it("expires a member whose frozen package was closed", async () => {
        const now = Date.now();
        const member = frozenMember({
            freezeStart: new Date(now - 10 * DAY),
            freezeEnd: new Date(now - DAY),
            subscriptions: [{ startDate: new Date(now - 20 * DAY), endDate: new Date(now + 20 * DAY), refunded: true }],
        });
        mockFind([member]);

        await processFreezeCycles();

        expect(member.status).toBe("expired");
    });

    it("loads only members with a freeze running now, and only the fields it needs", async () => {
        const now = Date.now();
        const starting = {
            status: "active",
            freeze: [{ startDate: new Date(now - DAY), endDate: new Date(now + 5 * DAY) }],
            save: vi.fn().mockResolvedValue(),
        };
        const calls = mockFind([], [starting]);

        await processFreezeCycles();

        const query = calls.find((q) => q.status === "active");
        expect(query.freeze.$elemMatch).toMatchObject({ endedBy: null });
        expect(query.freeze.$elemMatch.startDate.$lte).toBeInstanceOf(Date);
        expect(query.freeze.$elemMatch.endDate.$gt).toBeInstanceOf(Date);
        expect(calls.select).toHaveBeenCalledWith("tenantId status freeze");
        expect(starting.status).toBe("frozen");
        expect(starting.save).toHaveBeenCalled();
    });
});
