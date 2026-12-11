/**
 * Member app: answer a card tap that has more than one thing to check in for
 * (push "checkin_choice", or the prompt on the home screen).
 */
const svc = require("../services/accessCards/cardCheckIn");
const { attachPlanFeatures } = require("../middleware/authMiddleware");

function sendError(res, error) {
    if (error instanceof svc.CardError) {
        return res.status(error.statusCode).json({ code: error.code, message: error.message, ...(error.extra || {}) });
    }
    return res.status(500).json({ message: "Server error" });
}

const getPendingCardChoices = async (req, res) => {
    try {
        res.json({ entries: await svc.pendingForMember(req.memberAuth.memberId) });
    } catch (error) {
        sendError(res, error);
    }
};

const resolveCardChoice = async (req, res) => {
    try {
        attachPlanFeatures(req);
        const { entry, ok } = await svc.resolveEntry({
            entryId: req.params.entryId,
            key: req.body?.key,
            by: "MEMBER",
            memberId: req.memberAuth.memberId,
            tenant: req.tenant,
            planFeatures: req.planFeatures,
        });
        const view = svc.serializeEntry(entry);
        res.status(ok ? 200 : 422).json({
            outcome: view.status,
            code: ok ? undefined : view.errorCode,
            message: ok ? "You're checked in" : view.message,
            entry: view,
        });
    } catch (error) {
        sendError(res, error);
    }
};

module.exports = { getPendingCardChoices, resolveCardChoice };
