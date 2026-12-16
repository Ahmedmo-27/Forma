/**
 * Member web portal and app: check into a class by scanning the class's QR
 * code. The code names the class, not a date, so the scheduled class they mean is
 * worked out here. Runs the staff class check-in handler, so the same package rules apply: only a package that opens this
 * class, covers today and has credits left is used.
 */
const mongoose = require("mongoose");
const Tenant = require("../models/Tenant");
const Member = require("../models/Member");
const Session = require("../models/Session");
const SessionSlot = require("../models/SessionSlot");
const { attachPlanFeatures } = require("../middleware/authMiddleware");
const { invokeHandler } = require("../services/accessCards/cardCheckIn");
const { verifyClassQrToken } = require("../utils/classQrToken");
const { pickScannedSlot, COACH_OPENS_BEFORE_MS, COACH_CLOSES_AFTER_MS } = require("../utils/classCheckIn");
const { hasActiveBooking } = require("../services/memberApp/booking");
const { packageOpensSession } = require("../utils/sessionPackageUtils");
const { isClosedSubscription } = require("../utils/subscriptionUtils");
const { subscriptionUsableAtLocation } = require("../utils/packageLocationEligibility");

// A class lasts 24h at most (Session.defaultDurationMinutes); bounds the index scan.
const MAX_CLASS_MS = 24 * 60 * 60 * 1000;

/** The scheduled class a scan of this class's code is for, or { error }. */
async function findScannedSlot({ sessionId, memberId, now = new Date() }) {
    const slots = mongoose.Types.ObjectId.isValid(sessionId)
        ? await SessionSlot.find({
            sessionId,
            status: "scheduled",
            startAt: { $gte: new Date(now - MAX_CLASS_MS - COACH_CLOSES_AFTER_MS), $lte: new Date(+now + COACH_OPENS_BEFORE_MS) },
            endAt: { $gte: new Date(now - COACH_CLOSES_AFTER_MS) },
        }).select("sessionId locationId startAt endAt attendees.memberId").lean()
        : [];
    if (!slots.length) {
        return { error: { status: 400, code: "CLASS_CHECKIN_NOT_OPEN", message: "Check-in for this class opens 30 minutes before it starts and closes 30 minutes after it ends" } };
    }
    if (slots.length === 1) return { slot: slots[0] };

    const held = await Promise.all(slots.map((s) => hasActiveBooking({ slotId: s._id, memberId, now })));
    const member = await Member.findById(memberId).select("status subscriptions").populate("subscriptions.package").lean();
    const categoryId = (await Session.findById(sessionId).select("categoryId").lean())?.categoryId || null;
    // A frozen package may look ended; the check-in itself gives it its days back.
    const subs = (member?.subscriptions || []).filter((sub) => !isClosedSubscription(sub)
        && packageOpensSession(sub, sessionId, categoryId)
        && (member.status === "frozen" || (new Date(sub.startDate) <= now && new Date(sub.endDate) > now)));
    const picked = pickScannedSlot({
        slots,
        memberId,
        bookedIds: new Set(slots.filter((_, i) => held[i]).map((s) => String(s._id))),
        usable: (slot) => subs.some((sub) => subscriptionUsableAtLocation(sub, slot.locationId)),
        now,
    });
    if (picked.ambiguous) {
        return { error: { status: 409, code: "CLASS_AT_SEVERAL_BRANCHES", message: "This class is running at more than one branch right now. Ask reception to check you in." } };
    }
    return picked;
}

const memberClassCheckIn = async (req, res) => {
    try {
        const verified = verifyClassQrToken(req.body?.token, req.memberAuth.tenantId);
        if (verified.error) return res.status(verified.error.status).json(verified.error);

        attachPlanFeatures(req);
        if (Array.isArray(req.planFeatures) && !req.planFeatures.includes("packages")) {
            return res.status(403).json({ code: "FEATURE_DISABLED", message: "Class check-in isn't available at this gym" });
        }
        // Visit logs need a staff author: the owner, as for app payments.
        const owner = await Tenant.findById(req.memberAuth.tenantId).select("ownerUserId").lean();
        if (!owner?.ownerUserId) {
            return res.status(409).json({ code: "NO_OWNER", message: "The gym has no owner account to record the check-in" });
        }

        const scanned = await findScannedSlot({ sessionId: verified.sessionId, memberId: req.memberAuth.memberId });
        if (scanned.error) return res.status(scanned.error.status).json(scanned.error);

        const { checkInToSlot } = require("./classCheckInController");
        const result = await invokeHandler(checkInToSlot, {
            user: {
                id: String(owner.ownerUserId),
                _id: owner.ownerUserId,
                role: "Owner",
                tenantId: req.memberAuth.tenantId,
                featureAccess: { grants: [], revokes: [] },
            },
            tenant: req.tenant,
            planFeatures: req.planFeatures,
            classQrSelfCheckIn: true,
            headers: {},
            method: "POST",
            query: {},
            params: { id: String(scanned.slot._id) },
            // The member comes from the session only; source "qr" keeps the access-card branch rule.
            body: { member: req.memberAuth.memberId, source: "qr" },
        });
        const body = result.body || {};
        if (result.status >= 200 && result.status < 300) {
            return res.status(201).json({
                message: "You're checked in",
                sessionCreditsLeft: body.sessionCreditsLeft ?? null,
                packageName: body.attendee?.packageName || "",
            });
        }
        return res.status(result.status).json({ code: body.code, message: body.message });
    } catch (error) {
        res.status(500).json({ message: "Server error" });
    }
};

module.exports = { memberClassCheckIn };
