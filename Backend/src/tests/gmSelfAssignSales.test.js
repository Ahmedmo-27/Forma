import { describe, it, expect, vi, beforeEach } from "vitest";
import mongoose from "mongoose";
import Member from "../models/Member.js";
import User from "../models/User.js";
import Notification from "../models/Notification.js";
import Task from "../models/Task.js";
import { assignSalesman, bulkTransferSalesReps } from "../controllers/memberController.js";

const id = () => new mongoose.Types.ObjectId();

function mockRes() {
    const res = {};
    res.status = vi.fn(() => res);
    res.json = vi.fn(() => res);
    return res;
}

function fakeMember(assignedSales) {
    const member = {
        _id: id(),
        name: "Member One",
        assignedSales,
        userlog: [],
        save: vi.fn().mockResolvedValue(),
        populate: vi.fn().mockResolvedValue(),
    };
    return member;
}

function stubMember(member) {
    vi.spyOn(Member, "findOne").mockReturnValue({
        populate: vi.fn().mockResolvedValue(member),
    });
}

describe("General Manager as a sales rep", () => {
    beforeEach(() => {
        vi.restoreAllMocks();
        vi.spyOn(Notification, "create").mockResolvedValue({});
        vi.spyOn(Notification, "updateMany").mockResolvedValue({});
    });

    it("lets a GM take a member held by a Sales Manager", async () => {
        const gmId = id();
        const salesManagerId = id();
        vi.spyOn(User, "findById").mockResolvedValue({ _id: gmId, name: "GM", role: "General Manager" });
        const member = fakeMember(salesManagerId);
        stubMember(member);

        const res = mockRes();
        await assignSalesman(
            { params: { memberId: "101" }, body: { salesId: String(gmId) }, user: { id: String(gmId), role: "General Manager" } },
            res,
        );

        expect(res.status).toHaveBeenCalledWith(200);
        expect(member.assignedSales).toBe(String(gmId));
        expect(member.save).toHaveBeenCalled();
    });

    it("lets a Sales Manager assign a member to the GM", async () => {
        const gmId = id();
        vi.spyOn(User, "findById").mockResolvedValue({ _id: gmId, name: "GM", role: "General Manager" });
        const member = fakeMember(null);
        stubMember(member);

        const res = mockRes();
        await assignSalesman(
            { params: { memberId: "101" }, body: { salesId: String(gmId) }, user: { id: String(id()), role: "Sales Manager" } },
            res,
        );

        expect(res.status).toHaveBeenCalledWith(200);
        expect(member.assignedSales).toBe(String(gmId));
    });

    it("lets a manager bulk transfer to themselves without opening a task", async () => {
        const task = vi.spyOn(Task, "create").mockResolvedValue({ _id: id() });
        vi.spyOn(Member, "populate").mockResolvedValue();
        const transfer = async (role, toId, actorId) => {
            vi.spyOn(User, "findById").mockResolvedValue({ _id: toId, name: "Rep", role });
            const member = fakeMember(id());
            vi.spyOn(Member, "find").mockResolvedValue([member]);
            const res = mockRes();
            await bulkTransferSalesReps({
                body: { memberIds: [String(member._id)], toSalesRepId: String(toId), source: "tasks" },
                user: { id: String(actorId), role: "Sales Manager" },
            }, res);
            expect(res.json.mock.calls[0][0].transferredCount).toBe(1);
            expect(member.assignedSales).toBe(String(toId));
        };
        const me = id();
        await transfer("Sales Manager", me, me);
        expect(task).not.toHaveBeenCalled();
        await transfer("Sales", id(), me);
        expect(task).toHaveBeenCalledOnce();
    });

    it("still refuses a non-sales role as the rep", async () => {
        const accountantId = id();
        vi.spyOn(User, "findById").mockResolvedValue({ _id: accountantId, name: "Acc", role: "Accountant" });
        stubMember(fakeMember(null));

        const res = mockRes();
        await assignSalesman(
            { params: { memberId: "101" }, body: { salesId: String(accountantId) }, user: { id: String(id()), role: "Owner" } },
            res,
        );

        expect(res.status).toHaveBeenCalledWith(400);
    });
});
