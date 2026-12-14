/**
 * Member web portal and app: check into a class by scanning the class's QR
 * code (shown by staff from the schedule). Runs the staff class check-in
 * handler, so the same package rules apply: only a package that opens this
 * class, covers today and has credits left is used.
 */
const Tenant = require("../models/Tenant");
const { attachPlanFeatures } = require("../middleware/authMiddleware");
const { invokeHandler } = require("../services/accessCards/cardCheckIn");
const { verifyClassQrToken } = require("../utils/classQrToken");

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
            params: { id: verified.slotId },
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
