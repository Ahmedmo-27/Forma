/**
 * Freeze and PT requests from the member app (Phase 3).
 *
 * Members send a request; staff approve or deny it in the App inbox.
 * Approving a freeze applies the normal staff freeze (utils/memberFreeze), so
 * the package's freeze allowance and shared-package rules still decide.
 */
const mongoose = require("mongoose");
const Member = require("../../models/Member");
const MemberRequest = require("../../models/MemberRequest");
const { applyMemberFreeze, FreezeError, freezeDaysLeft, currentPackageTerms } = require("../../utils/memberFreeze");
const { cairoDayBounds, dayKey } = require("../../utils/revenueUtils");
const { publishLive } = require("../../utils/liveEvents");
const push = require("../push/memberPush");

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_FREEZE_START_DAYS = 60;

class RequestError extends Error {
    constructor(status, code, message, extra = {}) {
        super(message);
        this.statusCode = status;
        this.code = code;
        this.extra = extra;
    }
}

const isValidId = (value) => mongoose.Types.ObjectId.isValid(String(value || ""));
const DAY_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

function requestView(request) {
    if (!request) return null;
    return {
        id: String(request._id),
        type: request.type,
        status: request.status,
        freeze: request.type === "freeze"
            ? { startDate: request.freeze?.startDate || null, days: request.freeze?.days || null }
            : null,
        pt: request.type === "pt_session" ? { preferredTime: request.pt?.preferredTime || "" } : null,
        note: request.note || "",
        staffNote: request.staffNote || "",
        reviewedAt: request.reviewedAt || null,
        createdAt: request.createdAt,
    };
}

/** What the member can ask for right now, for the app's request form. */
function freezeAllowance(member) {
    const terms = currentPackageTerms(member);
    return {
        hasPackage: Boolean(terms),
        canFreeze: Boolean(terms) && member.status === "active" && !member.isBlocked && freezeDaysLeft(member) > 0,
        daysLeft: freezeDaysLeft(member),
        maxStartDays: MAX_FREEZE_START_DAYS,
    };
}

function cleanText(value, max) {
    return String(value || "").replace(/\s+/g, " ").trim().slice(0, max);
}

/** Start of the Cairo day for "YYYY-MM-DD" (a freeze starts at the start of a day). */
function startOfDay(key) {
    return cairoDayBounds(key, key).start;
}

async function createMemberRequest({ tenant, member, type, body = {}, now = new Date() }) {
    if (member.isBlocked) throw new RequestError(403, "MEMBER_BLOCKED", "Your account is on hold. Please ask reception.");
    const note = cleanText(body.note, 500);
    const doc = { type, memberId: member._id, memberName: member.name || "", note };

    if (type === "freeze") {
        const allowance = freezeAllowance(member);
        if (!allowance.canFreeze) {
            throw new RequestError(409, "FREEZE_NOT_AVAILABLE", allowance.hasPackage
                ? "Your package has no freeze days left."
                : "You need an active package to ask for a freeze.");
        }
        const days = Math.trunc(Number(body.days));
        if (!(days >= 1)) throw new RequestError(400, "INVALID_DAYS", "Choose how many days to freeze.");
        if (days > allowance.daysLeft) {
            throw new RequestError(409, "FREEZE_LIMIT", `You have ${allowance.daysLeft} freeze days left.`, { daysLeft: allowance.daysLeft });
        }
        const today = dayKey(now);
        const startKey = DAY_KEY_RE.test(String(body.startDate || "")) ? String(body.startDate) : today;
        if (startKey < today) throw new RequestError(400, "INVALID_START", "The freeze cannot start in the past.");
        const latest = dayKey(new Date(now.getTime() + MAX_FREEZE_START_DAYS * DAY_MS));
        if (startKey > latest) {
            throw new RequestError(400, "INVALID_START", `The freeze must start within ${MAX_FREEZE_START_DAYS} days.`);
        }
        doc.freeze = { startDate: startOfDay(startKey), days };
    } else if (type === "pt_session") {
        doc.pt = { preferredTime: cleanText(body.preferredTime, 120) };
        if (!doc.pt.preferredTime && !note) {
            throw new RequestError(400, "DETAILS_REQUIRED", "Tell the gym when suits you.");
        }
    } else {
        throw new RequestError(400, "INVALID_TYPE", "Unknown request type.");
    }

    let request;
    try {
        request = await MemberRequest.create(doc);
    } catch (error) {
        if (error?.code === 11000) {
            throw new RequestError(409, "REQUEST_ALREADY_PENDING", "You already have a request like this waiting.");
        }
        throw error;
    }
    publishLive(tenant._id, {
        type: "app-request",
        message: `${member.name || "A member"} sent a ${type === "freeze" ? "freeze" : "PT"} request`,
        requestId: String(request._id),
    });
    return request;
}

async function listMemberRequests({ memberId, limit = 30 }) {
    const rows = await MemberRequest.find({ memberId, type: { $ne: "pt_interest" } }).sort({ createdAt: -1 }).limit(limit).lean().exec();
    return rows.map(requestView);
}

async function cancelMemberRequest({ requestId, memberId }) {
    if (!isValidId(requestId)) throw new RequestError(404, "REQUEST_NOT_FOUND", "Request not found.");
    const request = await MemberRequest.findOneAndUpdate(
        { _id: requestId, memberId, status: "pending" },
        { $set: { status: "cancelled" } },
        { new: true }
    ).exec();
    if (!request) throw new RequestError(409, "REQUEST_NOT_PENDING", "This request was already handled.");
    return request;
}

/**
 * Staff decision. Approving a freeze applies it to the member (staff may adjust
 * the start date and days first); if the freeze is refused (limit reached,
 * member not active) the request stays pending and the error is returned.
 */
async function reviewMemberRequest({ requestId, decision, user, staffNote = "", startDate = null, days = null, now = new Date() }) {
    if (!isValidId(requestId)) throw new RequestError(404, "REQUEST_NOT_FOUND", "Request not found.");
    // "I'm interested in PT" is the head coach's to answer (services/memberApp/ptInterest).
    const request = await MemberRequest.findOne({ _id: requestId, status: "pending", type: { $ne: "pt_interest" } }).exec();
    if (!request) throw new RequestError(409, "REQUEST_NOT_PENDING", "This request was already handled.");
    const note = cleanText(staffNote, 500);

    if (decision === "approve" && request.type === "freeze") {
        const member = await Member.findById(request.memberId).exec();
        if (!member) throw new RequestError(404, "MEMBER_NOT_FOUND", "Member not found.");
        const startKey = DAY_KEY_RE.test(String(startDate || "")) ? String(startDate) : null;
        const start = startKey ? startOfDay(startKey) : new Date(request.freeze.startDate);
        const freezeDays = Math.trunc(Number(days)) >= 1 ? Math.trunc(Number(days)) : request.freeze.days;
        const end = new Date(start.getTime() + freezeDays * DAY_MS);
        try {
            await applyMemberFreeze(member, { startDate: start, endDate: end, createdBy: user.id, now });
        } catch (error) {
            if (error instanceof FreezeError) {
                throw new RequestError(error.statusCode, error.code, error.message);
            }
            throw error;
        }
        await member.save();
        request.freeze = { startDate: start, days: freezeDays };
    }

    request.status = decision === "approve" ? "approved" : "denied";
    request.staffNote = note;
    request.reviewedBy = user.id;
    request.reviewedAt = now;
    await request.save();
    push.notifyMember(request.memberId, decision === "approve" ? "request_approved" : "request_denied", {
        requestType: push.requestTypeLabel(request.type),
        note,
    });
    return request;
}

module.exports = {
    RequestError,
    MAX_FREEZE_START_DAYS,
    requestView,
    freezeAllowance,
    createMemberRequest,
    listMemberRequests,
    cancelMemberRequest,
    reviewMemberRequest,
};
