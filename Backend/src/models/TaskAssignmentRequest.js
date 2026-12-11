const mongoose = require("mongoose");
const tenantPlugin = require("../plugins/tenantPlugin");

const memberSnapshotSchema = new mongoose.Schema({
    member: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Member",
        required: true,
    },
    name: { type: String, default: "" },
    systemId: { type: mongoose.Schema.Types.Mixed, default: "" },
    memberId: { type: mongoose.Schema.Types.Mixed, default: null },
    phone: { type: String, default: "" },
}, { _id: false });

const taskAssignmentRequestSchema = new mongoose.Schema({
    requestedBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        required: true,
    },
    assignedTo: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        required: true,
    },
    targetRole: {
        type: String,
        enum: ["Sales", "Sales Manager", "General Manager", "Coach", "Head Coach"],
        required: true,
    },
    kind: {
        type: String,
        enum: ["sales", "coach"],
        required: true,
    },
    transferType: {
        type: String,
        enum: ["bulk", "quick"],
        default: "bulk",
    },
    title: {
        type: String,
        default: "Tasks",
    },
    reason: {
        type: String,
        default: null,
    },
    fromSalesRepId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        default: null,
    },
    members: {
        type: [memberSnapshotSchema],
        default: [],
    },
    status: {
        type: String,
        enum: ["pending", "accepted", "rejected"],
        default: "pending",
    },
    reviewedBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        default: null,
    },
    reviewedAt: {
        type: Date,
        default: null,
    },
    reviewNote: {
        type: String,
        default: null,
    },
    resultingTaskId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Task",
        default: null,
    },
}, { timestamps: true });

taskAssignmentRequestSchema.plugin(tenantPlugin);
taskAssignmentRequestSchema.index({ tenantId: 1, status: 1, createdAt: -1 });
taskAssignmentRequestSchema.index({ tenantId: 1, requestedBy: 1, createdAt: -1 });
taskAssignmentRequestSchema.index({ tenantId: 1, assignedTo: 1, status: 1 });

try {
    module.exports = mongoose.model("TaskAssignmentRequest");
} catch (_) {
    module.exports = mongoose.model("TaskAssignmentRequest", taskAssignmentRequestSchema);
}
