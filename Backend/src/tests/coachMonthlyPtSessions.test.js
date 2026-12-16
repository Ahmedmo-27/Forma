import { describe, it, expect, vi, beforeEach } from "vitest";
import mongoose from "mongoose";
import Member from "../models/Member";
import Tenant from "../models/Tenant";
import { checkInMember, sessionCheckIn_for_couch } from "../controllers/memberController";
import { buildCoachStats } from "../controllers/userController";

describe("Coach monthly PT sessions count", () => {
    const coachX = new mongoose.Types.ObjectId();
    const coachY = new mongoose.Types.ObjectId();
    const tenantId = new mongoose.Types.ObjectId().toString();
    const staffId = new mongoose.Types.ObjectId();

    const makeRes = () => ({
        status: vi.fn().mockReturnThis(),
        json: vi.fn().mockReturnThis(),
    });

    beforeEach(() => {
        vi.restoreAllMocks();
    });

    it("attributes monthly PT sessions to Coach X, stops when reassigned to Coach Y, and starts counting for Coach Y", () => {
        const now = new Date("2026-12-15T12:00:00.000Z");
        const prevMonth = new Date("2026-11-20T12:00:00.000Z");

        const member = {
            _id: new mongoose.Types.ObjectId(),
            current_couch: coachY, // reassigned from Coach X to Coach Y
            couch_subscription_status: "active",
            PT_sessions: 10,
            used_PT_sessions: 4,
            userlog: [
                // Previous month with Coach X -> should NOT count in December
                { type: "pt-session", coachId: coachX, sessionCount: 1, createdAt: prevMonth },
                // Two sessions in December while assigned to Coach X
                { type: "pt-session", coachId: coachX, sessionCount: 1, createdAt: new Date("2026-12-02T10:00:00.000Z") },
                { type: "pt-session", coachId: coachX, sessionCount: 1, createdAt: new Date("2026-12-05T10:00:00.000Z") },
                // Regular gym check-in should NOT increment PT session count
                { type: "check-in", createdAt: new Date("2026-12-06T10:00:00.000Z") },
                // One session in December after reassignment to Coach Y (Head Coach logged 2 sessions)
                { type: "pt-session", coachId: coachY, sessionCount: 2, createdAt: new Date("2026-12-10T10:00:00.000Z") },
            ],
        };

        const statsX = buildCoachStats([member], coachX, now);
        const statsY = buildCoachStats([member], coachY, now);

        expect(statsX.monthlyPTSessions).toBe(2);
        expect(statsX.total).toBe(0);

        expect(statsY.monthlyPTSessions).toBe(2);
        expect(statsY.total).toBe(1);
    });

    it("does not credit any coach when a PT check-in has coachId explicitly null", () => {
        const now = new Date("2026-12-15T12:00:00.000Z");
        const member = {
            current_couch: coachY,
            couch_subscription_status: "active",
            PT_sessions: 5,
            used_PT_sessions: 1,
            userlog: [
                { type: "pt-session", coachId: null, sessionCount: 1, createdAt: new Date("2026-12-03T10:00:00.000Z") },
            ],
        };

        expect(buildCoachStats([member], coachY, now).monthlyPTSessions).toBe(0);
    });

    it("records current_couch as coachId on front-desk PT check-in", async () => {
        vi.spyOn(Tenant, "findById").mockReturnValue({
            select: () => ({
                populate: () => ({ lean: vi.fn().mockResolvedValue({ tenantTypeId: null }) }),
                lean: vi.fn().mockResolvedValue({}),
            }),
        });

        const memberDocId = new mongoose.Types.ObjectId();
        const packId = new mongoose.Types.ObjectId();
        vi.spyOn(Member, "findOneAndUpdate").mockImplementation((_query, update) => ({
            lean: vi.fn().mockResolvedValue({
                pt_subscriptions: [{ _id: packId, sessions: 10, pricePaid: 5000, startDate: new Date("2026-01-01") }],
                userlog: [{ ...update.$push.userlog }],
                _id: memberDocId,
                name: "Member One",
                systemId: 101,
                status: "active",
                PT_sessions: 10,
                used_PT_sessions: 1,
                current_couch: coachX,
            }),
        }));
        const updateOneSpy = vi.spyOn(Member, "updateOne").mockResolvedValue({ modifiedCount: 1 });

        const req = {
            params: { memberId: "101" },
            body: { type: "pt" },
            user: { id: staffId, tenantId, role: "Receptionist" },
        };
        const res = makeRes();

        await checkInMember(req, res);

        expect(res.status).toHaveBeenCalledWith(201);
        expect(updateOneSpy).toHaveBeenCalledWith(
            expect.objectContaining({ _id: memberDocId }),
            { $set: { "userlog.$.coachId": coachX, "userlog.$.sessionValue": 500, "userlog.$.ptSubscriptionId": packId } },
        );
        expect(res.json.mock.calls[0][0].checkIn.coachId).toEqual(coachX);
    });

    it("records current_couch and sessionCount on coach PTcheckin", async () => {
        const member = {
            _id: new mongoose.Types.ObjectId(),
            current_couch: coachX,
            couch_subscription_status: "active",
            PT_sessions: 10,
            used_PT_sessions: 2,
            pt_subscriptions: [{ sessions: 10, pricePaid: 5000, startDate: new Date("2026-01-01") }],
            userlog: [],
            save: vi.fn().mockResolvedValue(true),
        };
        vi.spyOn(Member, "findOne").mockResolvedValue(member);

        const req = {
            body: { memberId: "101", numberOfSessions: 2 },
            user: { id: staffId, tenantId, role: "Head Coach" },
        };
        const res = makeRes();

        await sessionCheckIn_for_couch(req, res);

        expect(res.status).toHaveBeenCalledWith(200);
        expect(member.used_PT_sessions).toBe(4);
        expect(member.userlog).toHaveLength(1);
        expect(member.userlog[0]).toMatchObject({
            type: "pt-session",
            coachId: coachX,
            sessionCount: 2,
            sessionValue: 1000,
        });
    });
});
