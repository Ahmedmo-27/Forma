import { describe, it, expect, vi, beforeEach } from "vitest";
import mongoose from "mongoose";
import Member from "../models/Member";
import Tenant from "../models/Tenant";
import AuditLog from "../models/AuditLog";
import SessionSlot from "../models/SessionSlot";
import router from "../routes/membersRoutes";
import { updateCheckIn, deleteCheckIn } from "../controllers/memberController";

const userId = new mongoose.Types.ObjectId();
const tenantId = new mongoose.Types.ObjectId().toString();
const resMock = () => ({ status: vi.fn().mockReturnThis(), json: vi.fn().mockReturnThis() });
const lean = (value) => ({ lean: vi.fn().mockResolvedValue(value) });

beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(AuditLog, "create").mockResolvedValue({});
    vi.spyOn(Tenant, "findById").mockReturnValue({
        select: () => ({
            populate: () => ({ lean: vi.fn().mockResolvedValue({ tenantTypeId: null }) }),
            lean: vi.fn().mockResolvedValue({}),
        }),
    });
});

describe("Desk scan check-in looks up member IDs only", () => {
    const scanHandler = () => {
        const layer = router.stack.find((l) => l.route?.path === "/check-in" && l.route.methods.post);
        const stack = layer.route.stack;
        return stack[stack.length - 1].handle;
    };
    const scan = async (identifier) => {
        // cardCheckIn skips the branch QR/card mode lookup, which is not under test here.
        const req = { body: { identifier }, params: {}, cardCheckIn: true, user: { id: userId, tenantId, role: "Receptionist" } };
        const res = resMock();
        await scanHandler()(req, res, vi.fn());
        return { req, res };
    };

    it("reads a bare number as a member ID, never a system ID", async () => {
        const update = vi.spyOn(Member, "findOneAndUpdate").mockReturnValue(lean(null));
        vi.spyOn(Member, "findOne").mockReturnValue({ populate: vi.fn().mockResolvedValue(null) });
        const { res } = await scan("150");
        const filter = update.mock.calls[0][0];
        expect(filter.memberId).toBe(150);
        expect(JSON.stringify(filter)).not.toContain("systemId");
        expect(res.status).toHaveBeenCalledWith(404);
    });

    it("refuses a system ID", async () => {
        const update = vi.spyOn(Member, "findOneAndUpdate");
        const { res } = await scan("S150");
        expect(res.status).toHaveBeenCalledWith(400);
        expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ code: "MEMBER_ID_REQUIRED" }));
        expect(update).not.toHaveBeenCalled();
    });
});

describe("Editing a check-in record", () => {
    const memberId = new mongoose.Types.ObjectId();
    const entryId = new mongoose.Types.ObjectId();
    const call = async (fn, body = {}) => {
        const req = { params: { memberId: String(memberId), entryId: String(entryId) }, body, user: { id: userId, tenantId, role: "Receptionist" } };
        const res = resMock();
        await fn(req, res);
        return res;
    };

    it("changes the time with overwriteImmutable so Mongoose keeps createdAt", async () => {
        vi.spyOn(Member, "findOne").mockReturnValue(lean({ _id: memberId, userlog: [{ _id: entryId, createdAt: new Date() }] }));
        const update = vi.spyOn(Member, "updateOne").mockResolvedValue({ modifiedCount: 1 });
        const when = new Date(Date.now() - 3600 * 1000);
        const res = await call(updateCheckIn, { time: when.toISOString(), note: "  late tap  " });
        expect(res.json).toHaveBeenCalledWith({ message: "Check-in updated" });
        const [, update$, opts] = update.mock.calls[0];
        expect(update$.$set["userlog.$.createdAt"]).toEqual(when);
        expect(update$.$set["userlog.$.note"]).toBe("late tap");
        expect(opts).toEqual({ overwriteImmutable: true });
        // The real cast keeps createdAt only with that option.
        update.mockRestore();
        const q = Member.updateOne({}, { $set: { "userlog.$.createdAt": when } }, opts);
        expect(q._castUpdate(q._update).$set["userlog.$.createdAt"]).toEqual(when);
    });

    it("rejects a future time", async () => {
        const update = vi.spyOn(Member, "updateOne");
        const res = await call(updateCheckIn, { time: new Date(Date.now() + 3600 * 1000).toISOString() });
        expect(res.status).toHaveBeenCalledWith(400);
        expect(update).not.toHaveBeenCalled();
    });

    it("accepts the audit actions", () => {
        for (const action of ["checkin_updated", "checkin_deleted"]) {
            const err = new AuditLog({ action, actor: userId, tenantId, targetType: "member" }).validateSync();
            expect(err?.errors?.action).toBeUndefined();
        }
    });
});

describe("Deleting a check-in record", () => {
    const memberId = new mongoose.Types.ObjectId();
    const entryId = new mongoose.Types.ObjectId();
    const subId = new mongoose.Types.ObjectId();
    const call = async () => {
        const req = { params: { memberId: String(memberId), entryId: String(entryId) }, body: {}, user: { id: userId, tenantId, role: "Receptionist" } };
        const res = resMock();
        await deleteCheckIn(req, res);
        return res;
    };
    const sessionMember = () => ({
        _id: memberId,
        subscriptions: [{
            _id: subId,
            sessionsUsed: 10,
            subscriptionStatus: "completed",
            packageSnapshot: { name: "10 visits", accessType: "sessions", sessionLimit: 10 },
        }],
        markModified: vi.fn(),
        save: vi.fn().mockResolvedValue(true),
    });

    it("returns the visit to a session package and reopens it", async () => {
        vi.spyOn(Member, "findOneAndUpdate").mockReturnValue(lean({
            _id: memberId,
            userlog: [{ _id: entryId, type: "check-in", subscriptionId: subId, createdAt: new Date() }],
        }));
        const member = sessionMember();
        vi.spyOn(Member, "findById").mockResolvedValue(member);
        const res = await call();
        expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ refunded: true }));
        expect(member.subscriptions[0].sessionsUsed).toBe(9);
        expect(member.subscriptions[0].subscriptionStatus).toBe("active");
        expect(member.save).toHaveBeenCalled();
    });

    it("refunds nothing when the record was already removed (double click)", async () => {
        vi.spyOn(Member, "findOneAndUpdate").mockReturnValue(lean(null));
        const findById = vi.spyOn(Member, "findById");
        const res = await call();
        expect(res.status).toHaveBeenCalledWith(404);
        expect(findById).not.toHaveBeenCalled();
    });

    it("takes a class check-in off the class roster", async () => {
        const slotId = new mongoose.Types.ObjectId();
        vi.spyOn(Member, "findOneAndUpdate").mockReturnValue(lean({
            _id: memberId,
            userlog: [{ _id: entryId, type: "check-in", slotId, createdAt: new Date() }],
        }));
        vi.spyOn(Member, "findById").mockResolvedValue(sessionMember());
        const pull = vi.spyOn(SessionSlot, "updateOne").mockResolvedValue({});
        const res = await call();
        expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ refunded: false }));
        expect(pull).toHaveBeenCalledWith({ _id: slotId }, { $pull: { attendees: { memberId } } });
    });
});
