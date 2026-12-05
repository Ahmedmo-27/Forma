const User = require("../models/User");
const Member = require("../models/Member");
const Task = require("../models/Task");
const TaskAssignmentRequest = require("../models/TaskAssignmentRequest");
const {
    notifyTaskAssigned,
    notifyTaskAssignmentPending,
    notifyTaskAssignmentResolved,
} = require("../utils/notificationService");

function memberSnapshot(member) {
    return {
        member: member._id,
        name: member.name || "",
        systemId: member.systemId ?? "",
        memberId: member.memberId ?? null,
        phone: member.phones || "",
    };
}

async function notifyApproversOfPendingRequest({ request, actor, members }) {
    const approvers = await User.find({
        role: { $in: ["Owner", "General Manager"] },
    }).select("_id");

    const firstMember = Array.isArray(members) && members.length === 1 ? members[0] : null;
    await Promise.all(
        approvers.map((manager) =>
            notifyTaskAssignmentPending({
                recipientId: manager._id,
                actorId: actor?.id || actor?._id,
                requestId: request._id,
                requesterName: actor?.name,
                memberCount: members?.length || request.members?.length || 0,
                kind: request.kind,
                member: firstMember,
            }).catch(() => null)
        )
    );
}

async function createTaskAssignmentRequest({
    actor,
    assignedTo,
    targetRole,
    kind,
    transferType,
    members,
    title,
    reason = null,
    fromSalesRepId = null,
}) {
    const snapshots = (members || []).map(memberSnapshot);
    const request = await TaskAssignmentRequest.create({
        requestedBy: actor.id || actor._id,
        assignedTo,
        targetRole,
        kind,
        transferType,
        title: title || (transferType === "quick"
            ? "Quick Transfer (1 member)"
            : `Bulk Transfer (${snapshots.length} members)`),
        reason,
        fromSalesRepId,
        members: snapshots,
        status: "pending",
    });

    try {
        await notifyApproversOfPendingRequest({ request, actor, members });
    } catch (err) {
        console.error("Failed to notify approvers of task assignment request:", err.message);
    }

    return request;
}

async function applySalesTaskAssignment({
    actorId,
    assignedTo,
    targetRole,
    transferType,
    members,
    title,
    fromUserName = null,
    toUserName = null,
}) {
    const taskMemberItems = [];
    for (const member of members) {
        const prevName = member.assignedSales?.name || fromUserName || null;
        member.assignedSales = assignedTo;
        const logText = prevName && toUserName
            ? `Transferred from ${prevName} to ${toUserName}`
            : toUserName
                ? `Assigned to ${toUserName}`
                : "Assigned via approved task request";
        member.userlog.push({
            type: "assign",
            text: logText,
            createdBy: actorId,
        });
        await member.save();
        taskMemberItems.push({
            ...memberSnapshot(member),
            status: "pending",
        });
    }

    const task = await Task.create({
        createdBy: actorId,
        assignedTo,
        targetRole,
        transferType,
        title: title || `Bulk Transfer (${taskMemberItems.length} members)`,
        members: taskMemberItems,
        totalCount: taskMemberItems.length,
        completedCount: 0,
        status: "pending",
    });

    await notifyTaskAssigned({
        recipientId: assignedTo,
        members,
        actorId,
        taskId: task._id,
    }).catch(() => null);

    return task;
}

async function applyCoachTaskAssignment({
    actorId,
    assignedTo,
    targetRole,
    transferType,
    members,
    title,
    toUserName = null,
}) {
    const tenantFilter = members[0]?.tenantId ? { tenantId: members[0].tenantId } : {};
    const memberIds = members.map((m) => m._id);
    const bulkOps = memberIds.map((id) => ({
        updateOne: {
            filter: { _id: id, ...tenantFilter },
            update: {
                $set: { current_couch: assignedTo, couch_subscription_status: "active" },
                $push: {
                    userlog: {
                        type: "assign",
                        text: toUserName
                            ? `Assigned to ${toUserName}`
                            : "Assigned via approved task request",
                        createdBy: actorId,
                        createdAt: new Date(),
                    },
                },
            },
        },
    }));

    if (bulkOps.length) {
        await Member.bulkWrite(bulkOps);
    }

    const refreshed = await Member.find({ _id: { $in: memberIds } })
        .select("name systemId memberId phones");

    const taskMemberItems = refreshed.map((m) => ({
        ...memberSnapshot(m),
        status: "pending",
    }));

    const task = await Task.create({
        createdBy: actorId,
        assignedTo,
        targetRole,
        transferType,
        title: title || `Bulk Transfer (${taskMemberItems.length} members)`,
        members: taskMemberItems,
        totalCount: taskMemberItems.length,
        completedCount: 0,
        status: "pending",
    });

    await notifyTaskAssigned({
        recipientId: assignedTo,
        members: refreshed,
        actorId,
        taskId: task._id,
    }).catch(() => null);

    return task;
}

async function acceptTaskAssignmentRequest(request, reviewer) {
    const memberIds = (request.members || []).map((m) => m.member);
    const members = await Member.find({ _id: { $in: memberIds } });
    if (!members.length) {
        const err = new Error("No members found for this request");
        err.status = 400;
        throw err;
    }

    const assignee = await User.findById(request.assignedTo).select("name role");
    const actorId = request.requestedBy;
    let task;

    if (request.kind === "coach") {
        task = await applyCoachTaskAssignment({
            actorId,
            assignedTo: request.assignedTo,
            targetRole: request.targetRole,
            transferType: request.transferType,
            members,
            title: request.title,
            toUserName: assignee?.name,
        });
    } else {
        await Member.populate(members, { path: "assignedSales", select: "name" });
        task = await applySalesTaskAssignment({
            actorId,
            assignedTo: request.assignedTo,
            targetRole: request.targetRole,
            transferType: request.transferType,
            members,
            title: request.title,
            toUserName: assignee?.name,
        });
    }

    request.status = "accepted";
    request.reviewedBy = reviewer.id || reviewer._id;
    request.reviewedAt = new Date();
    request.resultingTaskId = task._id;
    await request.save();

    await notifyTaskAssignmentResolved({
        recipientId: request.requestedBy,
        actorId: reviewer.id || reviewer._id,
        requestId: request._id,
        status: "accepted",
        memberCount: request.members?.length || 0,
        kind: request.kind,
    }).catch(() => null);

    return { request, task };
}

async function rejectTaskAssignmentRequest(request, reviewer, reviewNote = null) {
    request.status = "rejected";
    request.reviewedBy = reviewer.id || reviewer._id;
    request.reviewedAt = new Date();
    request.reviewNote = reviewNote || null;
    await request.save();

    await notifyTaskAssignmentResolved({
        recipientId: request.requestedBy,
        actorId: reviewer.id || reviewer._id,
        requestId: request._id,
        status: "rejected",
        memberCount: request.members?.length || 0,
        kind: request.kind,
    }).catch(() => null);

    return request;
}

module.exports = {
    memberSnapshot,
    createTaskAssignmentRequest,
    applySalesTaskAssignment,
    applyCoachTaskAssignment,
    acceptTaskAssignmentRequest,
    rejectTaskAssignmentRequest,
};
