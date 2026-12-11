import { describe, it, expect, vi, beforeEach } from "vitest";
import mongoose from "mongoose";
import Member from "../models/Member.js";
import User from "../models/User.js";
import Notification from "../models/Notification.js";
import { assignSalesman } from "../controllers/memberController.js";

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
