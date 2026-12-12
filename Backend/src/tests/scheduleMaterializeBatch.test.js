import { describe, it, expect, vi, afterEach } from "vitest";
import mongoose from "mongoose";
import SessionSlot from "../models/SessionSlot";
import { materializeSeriesList } from "../services/scheduleService";
import { zonedLocalDateTimeUtc } from "../utils/scheduleTime";

// The timetable read used to run a findOne + updateOne per date per series,
// ~180 ms each against the production database: busy weeks timed out at 15 s.
// These pin the batched path: one read, at most one bulk update and one insert.

const TZ = "Africa/Cairo";
const oid = () => new mongoose.Types.ObjectId();

function makeSeries(overrides = {}) {
    return {
        _id: oid(),
        isActive: true,
        sessionId: oid(),
        locationId: oid(),
        coachIds: [oid()],
        guestCoachName: "",
        dayOfWeek: 2, // Tuesday
        startTimeLocal: "18:00",
        durationMinutes: 60,
        capacity: 20,
        effectiveFrom: new Date("2026-11-01T00:00:00.000Z"),
        effectiveUntil: null,
        ...overrides,
    };
}

function slotFor(series, dateKey, overrides = {}) {
    const startAt = zonedLocalDateTimeUtc(dateKey, series.startTimeLocal, TZ);
    return {
        _id: oid(),
        seriesId: series._id,
        startAt,
        endAt: new Date(startAt.getTime() + series.durationMinutes * 60000),
        sessionId: series.sessionId,
        locationId: series.locationId,
        coachIds: [...series.coachIds],
        guestCoachName: series.guestCoachName,
        capacity: series.capacity,
        status: "scheduled",
        seriesLocked: false,
        ...overrides,
    };
}

function mockExisting(slots) {
    return vi.spyOn(SessionSlot, "find").mockReturnValue({
        select: vi.fn().mockReturnValue({ lean: vi.fn().mockResolvedValue(slots) }),
    });
}

// Three Tuesdays: Nov 3, 10, 17.
const RANGE = { fromKey: "2026-11-01", toKey: "2026-11-20" };

describe("materializeSeriesList batching", () => {
    afterEach(() => vi.restoreAllMocks());

    it("reads once and writes nothing when every slot already matches", async () => {
        const series = makeSeries();
        const findSpy = mockExisting(["2026-11-03", "2026-11-10", "2026-11-17"].map((d) => slotFor(series, d)));
        const bulkSpy = vi.spyOn(SessionSlot, "bulkWrite").mockResolvedValue({});
        const insertSpy = vi.spyOn(SessionSlot, "insertMany").mockResolvedValue([]);

        const result = await materializeSeriesList([series], { ranges: [RANGE], timeZone: TZ });

        expect(result.created).toBe(0);
        expect(findSpy).toHaveBeenCalledTimes(1);
        expect(bulkSpy).not.toHaveBeenCalled();
        expect(insertSpy).not.toHaveBeenCalled();
    });

    it("refreshes changed slots in one bulk write, skips locked and cancelled, inserts the missing", async () => {
        const series = makeSeries({ capacity: 25 }); // the series grew
        // A second series whose slots are all cancelled: left alone.
        const cancelled = makeSeries();
        mockExisting([
            slotFor(series, "2026-11-03", { capacity: 20 }), // stale -> update
            slotFor(series, "2026-11-10", { capacity: 20, seriesLocked: true }), // locked -> keep
            // Nov 17 missing -> insert
            ...["2026-11-03", "2026-11-10", "2026-11-17"].map((d) => slotFor(cancelled, d, { status: "cancelled" })),
        ]);
        const bulkSpy = vi.spyOn(SessionSlot, "bulkWrite").mockResolvedValue({});
        const insertSpy = vi.spyOn(SessionSlot, "insertMany").mockImplementation(async (docs) => docs);

        const result = await materializeSeriesList([series, cancelled], { ranges: [RANGE], timeZone: TZ });

        expect(bulkSpy).toHaveBeenCalledTimes(1);
        const ops = bulkSpy.mock.calls[0][0];
        expect(ops).toHaveLength(1);
        expect(ops[0].updateOne.update.$set.capacity).toBe(25);
        expect(insertSpy).toHaveBeenCalledTimes(1);
        const docs = insertSpy.mock.calls[0][0];
        expect(docs).toHaveLength(1);
        expect(docs[0].startAt.getTime()).toBe(zonedLocalDateTimeUtc("2026-11-17", "18:00", TZ).getTime());
        expect(result.created).toBe(1);
    });

    it("dedupes overlapping ranges (horizon + requested week)", async () => {
        const series = makeSeries();
        mockExisting([]);
        const insertSpy = vi.spyOn(SessionSlot, "insertMany").mockImplementation(async (docs) => docs);

        await materializeSeriesList([series], {
            ranges: [RANGE, { fromKey: "2026-11-09", toKey: "2026-11-15" }],
            timeZone: TZ,
        });

        expect(insertSpy.mock.calls[0][0]).toHaveLength(3);
    });

    it("skips unique collisions with manual slots but rethrows other errors", async () => {
        const series = makeSeries();
        mockExisting([]);
        const dup = Object.assign(new Error("dup"), { writeErrors: [{ code: 11000 }] });
        vi.spyOn(SessionSlot, "insertMany").mockRejectedValueOnce(dup);

        const result = await materializeSeriesList([series], { ranges: [RANGE], timeZone: TZ });
        expect(result.created).toBe(2);

        const other = Object.assign(new Error("boom"), { writeErrors: [{ code: 121 }] });
        SessionSlot.insertMany.mockRejectedValueOnce(other);
        await expect(materializeSeriesList([series], { ranges: [RANGE], timeZone: TZ })).rejects.toThrow("boom");
    });
});
