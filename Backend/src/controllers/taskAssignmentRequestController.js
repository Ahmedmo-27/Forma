const TaskAssignmentRequest = require("../models/TaskAssignmentRequest");
const {
    acceptTaskAssignmentRequest,
    rejectTaskAssignmentRequest,
} = require("../services/taskAssignmentService");
const { parsePagination, buildPagination } = require("../utils/pagination");

function canReviewTaskAssignments(user) {
    return ["Owner", "General Manager"].includes(user?.role);
}

const getTaskAssignmentRequests = async (req, res) => {
    try {
        const { page, limit, skip } = parsePagination(req.query);
        const filter = {};

        if (!canReviewTaskAssignments(req.user)) {
            filter.requestedBy = req.user.id;
        } else if (req.query.requestedBy) {
            filter.requestedBy = req.query.requestedBy;
        }

        if (req.query.status && req.query.status !== "all") {
            if (req.query.status === "resolved") {
                filter.status = { $ne: "pending" };
            } else {
                filter.status = req.query.status;
            }
        }

        if (req.query.kind && ["sales", "coach"].includes(req.query.kind)) {
            filter.kind = req.query.kind;
        }

        const [total, requests] = await Promise.all([
            TaskAssignmentRequest.countDocuments(filter),
            TaskAssignmentRequest.find(filter)
                .populate("requestedBy", "name email role")
                .populate("assignedTo", "name email role")
                .populate("reviewedBy", "name email role")
                .sort({ createdAt: -1 })
                .skip(skip)
                .limit(limit),
        ]);

        res.json({
            requests,
            pagination: buildPagination(page, limit, total),
        });
    } catch (error) {
        res.status(500).json({ message: "Server error", error: error.message });
    }
};

const acceptRequest = async (req, res) => {
    try {
        if (!canReviewTaskAssignments(req.user)) {
            return res.status(403).json({ message: "Only Owner or General Manager can approve task assignments" });
        }

        const request = await TaskAssignmentRequest.findOne({
            _id: req.params.id,
            status: "pending",
        });
        if (!request) {
            return res.status(409).json({ message: "Request not found or already processed" });
        }

        const { request: updated, task } = await acceptTaskAssignmentRequest(request, req.user);
        const populated = await TaskAssignmentRequest.findById(updated._id)
            .populate("requestedBy", "name email role")
            .populate("assignedTo", "name email role")
            .populate("reviewedBy", "name email role");

        res.json({
            message: "Task assignment approved",
            request: populated,
            taskId: task?._id || null,
        });
    } catch (error) {
        const status = error.status || 500;
        res.status(status).json({ message: error.message || "Server error", error: error.message });
    }
};

const rejectRequest = async (req, res) => {
    try {
        if (!canReviewTaskAssignments(req.user)) {
            return res.status(403).json({ message: "Only Owner or General Manager can reject task assignments" });
        }

        const request = await TaskAssignmentRequest.findOne({
            _id: req.params.id,
            status: "pending",
        });
        if (!request) {
            return res.status(409).json({ message: "Request not found or already processed" });
        }

        const updated = await rejectTaskAssignmentRequest(
            request,
            req.user,
            req.body?.reviewNote || req.body?.note || null
        );
        const populated = await TaskAssignmentRequest.findById(updated._id)
            .populate("requestedBy", "name email role")
            .populate("assignedTo", "name email role")
            .populate("reviewedBy", "name email role");

        res.json({
            message: "Task assignment rejected",
            request: populated,
        });
    } catch (error) {
        res.status(500).json({ message: "Server error", error: error.message });
    }
};

module.exports = {
    getTaskAssignmentRequests,
    acceptRequest,
    rejectRequest,
    canReviewTaskAssignments,
};
