import { describe, it, expect, vi, afterEach } from "vitest";
import { createRequire } from "module";

const requireCjs = createRequire(import.meta.url);
const measurements = requireCjs("../services/coaching/measurements");
const BodyMeasurement = requireCjs("../models/BodyMeasurement");
const Member = requireCjs("../models/Member");
const Tenant = requireCjs("../models/Tenant");
const audit = requireCjs("../utils/audit");
const coachingNotify = requireCjs("../services/coaching/coachingNotify");
const { createBodyMeasurementSchema, updateBodyMeasurementSchema } = requireCjs("../validation/coachingProgressSchemas");

const COACH_ID = "64b000000000000000000c01";
const OTHER_COACH = "64b000000000000000000c02";
const RECEPTION_ID = "64b000000000000000000c03";
const MEMBER_ID = "64b000000000000000000a01";
const ENTRY_ID = "64b000000000000000000e01";
const TENANT = "64b000000000000000000f01";

const day = (offset) => new Date(Date.now() + offset * 86400000);
const member = {
    _id: MEMBER_ID, name: "Mona", current_couch: COACH_ID,
    pt_subscriptions: [{ _id: "64b000000000000000000b01", sessions: 12, startDate: day(-10), endDate: day(20), durationMonths: 1 }],
};
const coach = { id: COACH_ID, role: "Coach", tenantId: TENANT };
const otherCoach = { id: OTHER_COACH, role: "Coach", tenantId: TENANT };
const reception = { id: RECEPTION_ID, role: "Receptionist", tenantId: TENANT };
const owner = { id: "64b000000000000000000c04", role: "Owner", tenantId: TENANT };

function setup() {
    vi.spyOn(Member, "findById").mockReturnValue({ select: () => ({ lean: async () => member }) });
    vi.spyOn(Tenant, "findById").mockReturnValue({ select: () => ({ lean: async () => ({ settings: {} }) }) });
    vi.spyOn(audit, "writeAudit").mockResolvedValue(true);
    vi.spyOn(BodyMeasurement.prototype, "save").mockImplementation(async function save() { return this; });
    if (coachingNotify.measurementRecorded) vi.spyOn(coachingNotify, "measurementRecorded").mockResolvedValue(null);
}

function storedEntry(extra = {}) {
    return {
        _id: ENTRY_ID, memberId: MEMBER_ID, measuredAt: day(-1), weightKg: 80, coachComment: "", deletedAt: null,
        recordedBy: { kind: "staff", userId: RECEPTION_ID },
        save: vi.fn(async function save() { return this; }), ...extra,
    };
}

afterEach(() => vi.restoreAllMocks());

describe("measurement validation", () => {
    const valid = { memberId: MEMBER_ID, measuredAt: day(-1).toISOString(), weightKg: "82.5", bodyFatPct: "", skeletalMuscleMassKg: 35 };

    it("coerces numbers, clears empty fields and requires weight", () => {
        const parsed = createBodyMeasurementSchema.parse(valid);
        expect(parsed.weightKg).toBe(82.5);
        expect(parsed.bodyFatPct).toBeNull();
        expect(createBodyMeasurementSchema.safeParse({ ...valid, weightKg: undefined }).success).toBe(false);
    });

    it("rejects out-of-range values, unknown fields and future dates", () => {
        expect(createBodyMeasurementSchema.safeParse({ ...valid, bodyFatPct: 95 }).success).toBe(false);
        expect(createBodyMeasurementSchema.safeParse({ ...valid, weightKg: 5 }).success).toBe(false);
        expect(createBodyMeasurementSchema.safeParse({ ...valid, photoKey: "x" }).success).toBe(false);
        expect(createBodyMeasurementSchema.safeParse({ ...valid, measuredAt: day(5).toISOString() }).success).toBe(false);
        expect(createBodyMeasurementSchema.safeParse({ ...valid, memberId: "nope" }).success).toBe(false);
    });

    it("needs something to change on update", () => {
        expect(updateBodyMeasurementSchema.safeParse({}).success).toBe(false);
        expect(updateBodyMeasurementSchema.safeParse({ coachComment: "Great progress" }).success).toBe(true);
    });
});

describe("measurement access", () => {
    it("reception can add a staff entry; the member is not notified", async () => {
        setup();
        const out = await measurements.createMeasurement(reception, { memberId: MEMBER_ID, measuredAt: day(-1), weightKg: 80, coachComment: "ignored" });
        expect(out.recordedBy).toMatchObject({ kind: "staff", userId: RECEPTION_ID });
        expect(out.coachComment).toBe("");
        expect(out.canEdit).toBe(true);
        expect(out.canComment).toBe(false);
        expect(audit.writeAudit).toHaveBeenCalledWith(expect.objectContaining({ action: "body_measurement_recorded", targetType: "body_measurement" }));
        if (coachingNotify.measurementRecorded) expect(coachingNotify.measurementRecorded).not.toHaveBeenCalled();
    });

    it("refuses a coach who is not the member's coach", async () => {
        setup();
        await expect(measurements.createMeasurement(otherCoach, { memberId: MEMBER_ID, measuredAt: day(-1), weightKg: 80 }))
            .rejects.toMatchObject({ status: 403, code: "COACHING_NOT_ASSIGNED_COACH" });
        await expect(measurements.listForMember(otherCoach, MEMBER_ID)).rejects.toMatchObject({ status: 403 });
    });

    it("refuses roles without progress access", async () => {
        setup();
        await expect(measurements.listForMember({ id: "64b000000000000000000c09", role: "Sales", tenantId: TENANT }, MEMBER_ID))
            .rejects.toMatchObject({ status: 403 });
    });

    it("reception edits only its own entries and never comments", async () => {
        setup();
        const mine = storedEntry();
        vi.spyOn(BodyMeasurement, "findById").mockResolvedValue(mine);
        const out = await measurements.updateMeasurement(reception, ENTRY_ID, { weightKg: 79 });
        expect(out.weightKg).toBe(79);
        await expect(measurements.updateMeasurement(reception, ENTRY_ID, { coachComment: "hi" })).rejects.toMatchObject({ status: 403 });

        BodyMeasurement.findById.mockResolvedValue(storedEntry({ recordedBy: { kind: "staff", userId: COACH_ID } }));
        await expect(measurements.updateMeasurement(reception, ENTRY_ID, { weightKg: 79 })).rejects.toMatchObject({ status: 403 });
        await expect(measurements.deleteMeasurement(reception, ENTRY_ID)).rejects.toMatchObject({ status: 403 });
    });

    it("the member's coach and the owner can comment, edit and soft-delete any entry", async () => {
        setup();
        const entry = storedEntry();
        vi.spyOn(BodyMeasurement, "findById").mockResolvedValue(entry);
        const out = await measurements.updateMeasurement(coach, ENTRY_ID, { coachComment: "Nice cut" });
        expect(out.coachComment).toBe("Nice cut");
        expect(audit.writeAudit).toHaveBeenLastCalledWith(expect.objectContaining({ action: "body_measurement_updated", meta: expect.objectContaining({ fields: ["coachComment"] }) }));
        await measurements.deleteMeasurement(owner, ENTRY_ID);
        expect(entry.deletedAt).toBeInstanceOf(Date);
        expect(audit.writeAudit).toHaveBeenLastCalledWith(expect.objectContaining({ action: "body_measurement_deleted" }));
    });

    it("treats a deleted entry as missing", async () => {
        setup();
        vi.spyOn(BodyMeasurement, "findById").mockResolvedValue(storedEntry({ deletedAt: new Date() }));
        await expect(measurements.updateMeasurement(coach, ENTRY_ID, { weightKg: 70 })).rejects.toMatchObject({ status: 404 });
    });
});

describe("deltas and PT periods", () => {
    it("computes each field's change against the previous entry that had it", () => {
        const deltas = measurements.computeDeltas([
            { weightKg: 90, bodyFatPct: 30 },
            { weightKg: 88.4, bodyFatPct: null },
            { weightKg: 87, bodyFatPct: 27.5 },
        ]);
        expect(deltas[0].weightKg).toBeNull();
        expect(deltas[1].weightKg).toBe(-1.6);
        expect(deltas[1].bodyFatPct).toBeNull();
        expect(deltas[2].bodyFatPct).toBe(-2.5);
    });

    it("groups entries into PT periods, skips refunded ones and counts entries outside every period", () => {
        const pts = [
            { _id: "p2", startDate: new Date("2026-03-01"), endDate: new Date("2026-03-31"), sessions: 12 },
            { _id: "p1", startDate: new Date("2026-01-01"), endDate: new Date("2026-01-31"), sessions: 8 },
            { _id: "px", startDate: new Date("2026-02-01"), endDate: new Date("2026-02-28"), refunded: true },
        ];
        const entries = [
            { id: "a", measuredAt: new Date("2026-01-02T10:00:00"), weightKg: 90, skeletalMuscleMassKg: 30 },
            { id: "b", measuredAt: new Date("2026-01-31T18:00:00"), weightKg: 87, skeletalMuscleMassKg: 31 },
            { id: "c", measuredAt: new Date("2026-02-15T10:00:00"), weightKg: 88 },
            { id: "d", measuredAt: new Date("2026-03-10T10:00:00"), weightKg: 86 },
        ];
        const { periods, outsideCount } = measurements.groupIntoPeriods(entries, pts, new Date("2026-03-15"));
        expect(periods.map((p) => p.id)).toEqual(["p1", "p2"]);
        expect(periods[0].measurementIds).toEqual(["a", "b"]);
        expect(periods[0].change.weightKg).toEqual({ first: 90, latest: 87, delta: -3 });
        expect(periods[0].change.skeletalMuscleMassKg.delta).toBe(1);
        expect(periods[1].change.weightKg).toEqual({ first: 86, latest: 86, delta: null });
        expect(periods[1].active).toBe(true);
        expect(outsideCount).toBe(1);
    });

    it("lists newest first with deltas and periods", async () => {
        setup();
        const rows = [
            { _id: "64b000000000000000000e01", memberId: MEMBER_ID, measuredAt: day(-8), weightKg: 80, recordedBy: { kind: "staff", userId: { _id: RECEPTION_ID, name: "Rana" } } },
            { _id: "64b000000000000000000e02", memberId: MEMBER_ID, measuredAt: day(-1), weightKg: 78.5, photoKey: "inb-x.jpg", recordedBy: { kind: "member" } },
        ];
        const chain = { sort: () => chain, populate: () => chain, lean: async () => rows };
        const find = vi.spyOn(BodyMeasurement, "find").mockReturnValue(chain);
        const out = await measurements.listForMember(coach, MEMBER_ID);
        expect(find).toHaveBeenCalledWith(expect.objectContaining({ deletedAt: null }));
        expect(out.measurements[0]).toMatchObject({ weightKg: 78.5, hasPhoto: true, delta: expect.objectContaining({ weightKg: -1.5 }) });
        expect(out.measurements[1].recordedBy.name).toBe("Rana");
        expect(out.periods).toHaveLength(1);
        expect(out.periods[0].count).toBe(2);
        expect(out.access).toMatchObject({ canAdd: true, canComment: true });
    });
});
