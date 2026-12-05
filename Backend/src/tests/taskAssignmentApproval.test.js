import { describe, it, expect, vi, beforeEach } from "vitest";
import mongoose from "mongoose";
import {
    isDefaultTaskAssigner,
    requiresTaskApproval,
    isTaskAssignmentSource,
} from "../utils/accessControl.js";
import TaskAssignmentRequest from "../models/TaskAssignmentRequest.js";
import Task from "../models/Task.js";
import Member from "../models/Member.js";
import User from "../models/User.js";
import Notification from "../models/Notification.js";
import {
    acceptTaskAssignmentRequest,
    rejectTaskAssignmentRequest,
    createTaskAssignmentRequest,
} from "../services/taskAssignmentService.js";
import {
    acceptRequest,
    rejectRequest,
} from "../controllers/taskAssignmentRequestController.js";

describe("Task approval helpers", () => {
    it("treats Owner, GM, Sales Manager, Head Coach as default assigners", () => {
        expect(isDefaultTaskAssigner({ role: "Owner" })).toBe(true);
        expect(isDefaultTaskAssigner({ role: "General Manager" })).toBe(true);
        expect(isDefaultTaskAssigner({ role: "Sales Manager" })).toBe(true);
        expect(isDefaultTaskAssigner({ role: "Head Coach" })).toBe(true);
        expect(isDefaultTaskAssigner({ role: "Receptionist" })).toBe(false);
        expect(isDefaultTaskAssigner({ role: "Accountant" })).toBe(false);
        expect(isDefaultTaskAssigner({ role: "Sales" })).toBe(false);
    });

    it("requires approval only for non-default assigners", () => {
        expect(requiresTaskApproval({ role: "Sales Manager" })).toBe(false);
        expect(requiresTaskApproval({ role: "Owner" })).toBe(false);
        expect(requiresTaskApproval({ role: "Receptionist" })).toBe(true);
        expect(requiresTaskApproval({ role: "Accountant" })).toBe(true);
    });

    it("detects tasks UI sources", () => {
        expect(isTaskAssignmentSource({ source: "tasks" })).toBe(true);
        expect(isTaskAssignmentSource({ source: "filter" })).toBe(true);
        expect(isTaskAssignmentSource({ isTask: true })).toBe(true);
        expect(isTaskAssignmentSource({ reason: "Quick Transfer from Management" })).toBe(false);
        expect(isTaskAssignmentSource({})).toBe(false);
    });
});

describe("Task assignment request create / accept / reject", () => {
    beforeEach(() => {
        vi.restoreAllMocks();
    });

    it("creates a pending request without transferring members", async () => {
        const requestId = new mongoose.Types.ObjectId();
        const memberId = new mongoose.Types.ObjectId();
        const assigneeId = new mongoose.Types.ObjectId();
        const actorId = new mongoose.Types.ObjectId();

        vi.spyOn(TaskAssignmentRequest, "create").mockResolvedValue({
            _id: requestId,
            kind: "sales",
            members: [{ member: memberId }],
            status: "pending",
        });
        vi.spyOn(User, "find").mockReturnValue({
            select: vi.fn().mockResolvedValue([{ _id: new mongoose.Types.ObjectId() }]),
        });
        vi.spyOn(Notification, "create").mockResolvedValue({});

        const request = await createTaskAssignmentRequest({
            actor: { id: actorId, name: "Reception Desk" },
            assignedTo: assigneeId,
            targetRole: "Sales",
            kind: "sales",
            transferType: "bulk",
            members: [{ _id: memberId, name: "Member One", systemId: 101, phones: "010" }],
            title: "Bulk Transfer (1 members)",
        });

        expect(TaskAssignmentRequest.create).toHaveBeenCalledTimes(1);
        const payload = TaskAssignmentRequest.create.mock.calls[0][0];
        expect(payload.status).toBe("pending");
        expect(payload.assignedTo).toBe(assigneeId);
        expect(payload.members).toHaveLength(1);
        expect(request._id).toEqual(requestId);
    });

    it("accept applies sales transfer and creates a Task", async () => {
        const requestId = new mongoose.Types.ObjectId();
        const memberId = new mongoose.Types.ObjectId();
        const assigneeId = new mongoose.Types.ObjectId();
        const requesterId = new mongoose.Types.ObjectId();
        const reviewerId = new mongoose.Types.ObjectId();

        const member = {
            _id: memberId,
            name: "Member One",
            systemId: 101,
            memberId: 201,
            phones: "010",
            assignedSales: null,
            userlog: [],
            save: vi.fn().mockResolvedValue(true),
        };

        const request = {
            _id: requestId,
            requestedBy: requesterId,
            assignedTo: assigneeId,
            targetRole: "Sales",
            kind: "sales",
            transferType: "bulk",
            title: "Bulk Transfer (1 members)",
            members: [{ member: memberId, name: "Member One" }],
            status: "pending",
            save: vi.fn().mockResolvedValue(true),
        };

        const taskId = new mongoose.Types.ObjectId();
        vi.spyOn(Member, "find").mockResolvedValue([member]);
        vi.spyOn(Member, "populate").mockResolvedValue([member]);
        vi.spyOn(User, "findById").mockReturnValue({
            select: vi.fn().mockResolvedValue({ _id: assigneeId, name: "Sales Ali", role: "Sales" }),
        });
        vi.spyOn(Task, "create").mockResolvedValue({ _id: taskId });
        vi.spyOn(Notification, "create").mockResolvedValue({});

        const result = await acceptTaskAssignmentRequest(request, { id: reviewerId, role: "Owner" });

        expect(member.assignedSales).toEqual(assigneeId);
        expect(member.save).toHaveBeenCalled();
        expect(Task.create).toHaveBeenCalledTimes(1);
        expect(request.status).toBe("accepted");
        expect(request.resultingTaskId).toEqual(taskId);
        expect(result.task._id).toEqual(taskId);
    });

    it("reject leaves members untouched and marks rejected", async () => {
        const request = {
            _id: new mongoose.Types.ObjectId(),
            requestedBy: new mongoose.Types.ObjectId(),
            kind: "sales",
            members: [{ member: new mongoose.Types.ObjectId() }],
            status: "pending",
            save: vi.fn().mockResolvedValue(true),
        };
        vi.spyOn(Notification, "create").mockResolvedValue({});
        vi.spyOn(Member, "find");

        const updated = await rejectTaskAssignmentRequest(request, { id: new mongoose.Types.ObjectId() }, "Nope");

        expect(updated.status).toBe("rejected");
        expect(updated.reviewNote).toBe("Nope");
        expect(Member.find).not.toHaveBeenCalled();
        expect(request.save).toHaveBeenCalled();
    });

    it("accept endpoint forbids non Owner/GM", async () => {
        const req = {
            params: { id: new mongoose.Types.ObjectId().toString() },
            user: { id: new mongoose.Types.ObjectId(), role: "Sales Manager" },
        };
        const res = {
            status: vi.fn().mockReturnThis(),
            json: vi.fn(),
        };

        await acceptRequest(req, res);

        expect(res.status).toHaveBeenCalledWith(403);
        expect(res.json.mock.calls[0][0].message).toMatch(/Owner or General Manager/i);
    });

    it("reject endpoint forbids non Owner/GM", async () => {
        const req = {
            params: { id: new mongoose.Types.ObjectId().toString() },
            user: { id: new mongoose.Types.ObjectId(), role: "Head Coach" },
            body: {},
        };
        const res = {
            status: vi.fn().mockReturnThis(),
            json: vi.fn(),
        };

        await rejectRequest(req, res);

        expect(res.status).toHaveBeenCalledWith(403);
    });
});
