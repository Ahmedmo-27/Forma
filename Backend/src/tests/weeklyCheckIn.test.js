import { afterEach, describe, expect, it, vi } from "vitest";
import { createRequire } from "module";

const require = createRequire(import.meta.url);
const mongoose = require("mongoose");
const Member = require("../models/Member");
const WeeklyCheckIn = require("../models/WeeklyCheckIn");
const checkIn = require("../services/coaching/weeklyCheckIn");

const memberId = new mongoose.Types.ObjectId();
const PT = { startDate: new Date("2026-12-01"), endDate: new Date("2026-12-31"), sessions: 8 };
function query(value) {
    const q = {};
    for (const m of ["select", "sort", "limit", "lean"]) q[m] = () => q;
    q.exec = async () => value;
    return q;
}
afterEach(() => vi.restoreAllMocks());

describe("weekly check-in", () => {
    it("keys the week by its Saturday, Cairo time", () => {
        expect(checkIn.weekKeyOf(new Date("2026-12-18T10:00:00Z"))).toBe("2026-12-12"); // Friday
        expect(checkIn.weekKeyOf(new Date("2026-12-19T10:00:00Z"))).toBe("2026-12-19"); // Saturday
        expect(checkIn.weekKeyOf(new Date("2026-12-18T22:30:00Z"))).toBe("2026-12-19"); // already Saturday in Cairo
    });

    it("saves one per week for PT members only, without touching the coach's note", async () => {
        const find = vi.spyOn(Member, "findById").mockReturnValue(query({ _id: memberId, pt_subscriptions: [PT], subscriptions: [] }));
        const upsert = vi.spyOn(WeeklyCheckIn, "findOneAndUpdate").mockReturnValue(query({ _id: memberId, weekKey: "2026-12-12", energy: 4, sleep: 3, stress: 2 }));
        const body = { energy: 4, sleep: 3, stress: 2, comment: "" };
        await checkIn.save({ memberId, body, now: new Date("2026-12-18T10:00:00Z") });
        const [filter, update, opts] = upsert.mock.calls[0];
        expect(filter).toEqual({ memberId, weekKey: "2026-12-12" });
        expect(Object.keys(update.$set)).not.toContain("coachFeedback");
        expect(opts.upsert).toBe(true);

        find.mockReturnValue(query({ _id: memberId, pt_subscriptions: [], subscriptions: [] }));
        await expect(checkIn.save({ memberId, body, now: new Date("2026-12-18T10:00:00Z") })).rejects.toMatchObject({ code: "PT_REQUIRED" });
    });
});
