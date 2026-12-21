import { afterEach, describe, expect, it, vi } from "vitest";
import { createRequire } from "module";

const require = createRequire(import.meta.url);
const mongoose = require("mongoose");
const DailyHealth = require("../models/DailyHealth");
const health = require("../services/memberApp/health");
const { resolveMemberAppConfig } = require("../services/memberApp/config");
const { healthDaysSchema } = require("../validation/memberHealthSchemas");

const memberId = String(new mongoose.Types.ObjectId());
const now = new Date("2026-12-21T10:00:00Z");
function rows(value) {
    const q = {};
    for (const m of ["sort", "lean"]) q[m] = () => q;
    q.exec = async () => value;
    return q;
}
afterEach(() => vi.restoreAllMocks());

describe("member health", () => {
    it("saves each day for the signed-in member only, leaving out values the phone did not send", async () => {
        const write = vi.spyOn(DailyHealth, "bulkWrite").mockResolvedValue({});
        const find = vi.spyOn(DailyHealth, "find").mockReturnValue(rows([{ date: "2026-12-21", steps: 8000, syncedAt: now }]));
        const res = await health.saveDays({ memberId, tenant: {}, now, days: [{ date: "2026-12-21", steps: 8000 }] });

        const { filter, update, upsert } = write.mock.calls[0][0][0].updateOne;
        expect(filter).toEqual({ memberId, date: "2026-12-21" });
        expect(update).toEqual({ $set: { steps: 8000, syncedAt: now } });
        expect(upsert).toBe(true);
        expect(find).toHaveBeenCalledWith({ memberId, date: { $gte: "2026-11-22" } });
        expect(res.days[0]).toMatchObject({ steps: 8000, sleepMinutes: null, workouts: [] });
    });

    it("refuses days outside the window and writes nothing", async () => {
        const write = vi.spyOn(DailyHealth, "bulkWrite").mockResolvedValue({});
        for (const date of ["2026-11-01", "2026-12-25"]) {
            await expect(health.saveDays({ memberId, tenant: {}, now, days: [{ date }] })).rejects.toMatchObject({ code: "HEALTH_DATE_OUT_OF_RANGE" });
        }
        expect(write).not.toHaveBeenCalled();
    });

    it("refuses impossible numbers, bad dates and fields it does not know", () => {
        const ok = (day) => healthDaysSchema.safeParse({ days: [{ date: "2026-12-21", ...day }] }).success;
        expect(ok({ steps: 9000, workouts: [{ type: "RUNNING", startAt: "2026-12-21T07:00:00.000Z", minutes: 30 }], sources: ["Garmin Connect"] })).toBe(true);
        expect(ok({ steps: -1 })).toBe(false);
        expect(ok({ sleepMinutes: 1441 })).toBe(false);
        expect(ok({ date: "2026-02-31" })).toBe(false);
        expect(ok({ memberId: "someone-else" })).toBe(false);
    });

    it("is offered to members, not guests", () => {
        expect(resolveMemberAppConfig({}, { viewer: "member", features: [] }).health).toBe(true);
        expect(resolveMemberAppConfig({}, { viewer: "guest", features: [] }).health).toBe(false);
    });
});
