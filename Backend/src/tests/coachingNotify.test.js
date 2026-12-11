import { describe, it, expect, vi, afterEach } from "vitest";
import { createRequire } from "module";

const requireCjs = createRequire(import.meta.url);
const coachingNotify = requireCjs("../services/coaching/coachingNotify");
const memberPush = requireCjs("../services/push/memberPush");
const notificationService = requireCjs("../utils/notificationService");
const Notification = requireCjs("../models/Notification");

const MEMBER = "64b000000000000000000a01";
const COACH = "64b000000000000000000c01";
const PLAN = "64b000000000000000000b01";

const plan = (extra = {}) => ({
    _id: PLAN, memberId: MEMBER, title: "Push Pull Legs", status: "published", version: 1, visibleToMember: true,
    startDate: new Date(Date.now() - 86400000), endDate: null, ...extra,
});
const member = { _id: MEMBER, name: "Mona", current_couch: COACH };

afterEach(() => vi.restoreAllMocks());

describe("planPublished", () => {
    it("pushes 'new plan' on the first publish and 'updated' after", async () => {
        const push = vi.spyOn(memberPush, "notifyMember").mockResolvedValue({ sent: 1 });
        await coachingNotify.planPublished({ kind: "workout", plan: plan(), member });
        expect(push).toHaveBeenLastCalledWith(MEMBER, "coaching_plan_published", { planKind: "workout", planId: PLAN, title: "Push Pull Legs" });
        await coachingNotify.planPublished({ kind: "nutrition", plan: plan({ version: 3 }), member });
        expect(push).toHaveBeenLastCalledWith(MEMBER, "coaching_plan_updated", expect.objectContaining({ planKind: "nutrition" }));
    });

    it("sends nothing for a hidden plan or one that hasn't started", async () => {
        const push = vi.spyOn(memberPush, "notifyMember").mockResolvedValue({});
        await coachingNotify.planPublished({ kind: "workout", plan: plan({ visibleToMember: false }), member });
        await coachingNotify.planPublished({ kind: "workout", plan: plan({ startDate: new Date(Date.now() + 5 * 86400000) }), member });
        await coachingNotify.planPublished({ kind: "workout", plan: plan({ status: "draft" }), member });
        expect(push).not.toHaveBeenCalled();
    });

    it("never throws", async () => {
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        vi.spyOn(memberPush, "notifyMember").mockRejectedValue(new Error("boom"));
        await expect(coachingNotify.planPublished({ kind: "workout", plan: plan(), member })).resolves.toBeNull();
        await expect(coachingNotify.planPublished(undefined)).resolves.toBeNull();
        expect(warn).toHaveBeenCalled();
    });

    it("has English and Arabic wording for both plan kinds", () => {
        for (const kind of ["coaching_plan_published", "coaching_plan_updated"]) {
            for (const planKind of ["workout", "nutrition"]) {
                const [msgEn, msgAr] = memberPush.buildMessages(kind, { planKind, planId: PLAN, title: "PPL" }, [
                    { fid: "f1", locale: "en" },
                    { fid: "f2", locale: "ar" },
                ]);
                expect(msgEn.notification.title).toBeTruthy();
                expect(msgEn.notification.body).toContain("PPL");
                expect(msgAr.notification.body).toContain("PPL");
                expect(msgAr.notification.title).not.toBe(msgEn.notification.title);
                expect(msgEn.data).toMatchObject({ kind, section: "coaching", planId: PLAN, planKind });
            }
        }
    });
});

describe("measurementRecorded", () => {
    it("tells the member's coach with the member name and weight", async () => {
        const create = vi.spyOn(Notification, "create").mockResolvedValue({});
        await coachingNotify.measurementRecorded({ measurement: { _id: "m1", weightKg: 82.5, recordedBy: { kind: "member" } }, member });
        expect(create).toHaveBeenCalledWith(expect.objectContaining({
            recipient: COACH,
            type: "coaching_measurement_logged",
            member: MEMBER,
            message: expect.stringContaining("Mona"),
            metadata: expect.objectContaining({ memberName: "Mona", weightKg: 82.5 }),
        }));
        expect(create.mock.calls[0][0].message).toContain("82.5 kg");
    });

    it("skips members without a coach and the coach's own entries", async () => {
        const notify = vi.spyOn(notificationService, "notifyCoachingMeasurementLogged").mockResolvedValue({});
        await coachingNotify.measurementRecorded({ measurement: { weightKg: 80 }, member: { ...member, current_couch: null } });
        await coachingNotify.measurementRecorded({ measurement: { weightKg: 80, recordedBy: { kind: "staff", userId: COACH } }, member });
        expect(notify).not.toHaveBeenCalled();
    });

    it("never throws", async () => {
        vi.spyOn(console, "warn").mockImplementation(() => {});
        vi.spyOn(Notification, "create").mockRejectedValue(new Error("db down"));
        await expect(coachingNotify.measurementRecorded({ measurement: { weightKg: 80 }, member })).resolves.toBeNull();
        await expect(coachingNotify.measurementRecorded()).resolves.toBeNull();
    });

    it("accepts the new notification types", () => {
        const types = Notification.schema.path("type").enumValues;
        expect(types).toEqual(expect.arrayContaining(["coaching_measurement_logged", "coaching_inactive_client"]));
    });
});
