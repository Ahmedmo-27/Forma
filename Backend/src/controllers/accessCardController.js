/**
 * Staff endpoints for physical access cards and card-tap check-in.
 * The logic lives in services/accessCards/cardCheckIn.js.
 */
const svc = require("../services/accessCards/cardCheckIn");
const { userCanAccessLocation } = require("../utils/locationScope");

function sendError(res, error) {
    if (error instanceof svc.CardError) {
        return res.status(error.statusCode).json({ code: error.code, message: error.message, ...(error.extra || {}) });
    }
    return res.status(500).json({ message: error?.message || "Server error" });
}

function branchGuard(req) {
    return (locationId) => req.user.role === "Owner" || userCanAccessLocation(req.user, req.tenant, locationId);
}

const listMemberCards = async (req, res) => {
    try {
        res.json({ cards: await svc.listCards(req.params.memberId) });
    } catch (error) {
        sendError(res, error);
    }
};

const issueMemberCard = async (req, res) => {
    try {
        const card = await svc.issueCard({
            memberId: req.params.memberId,
            code: req.body?.code,
            replace: req.body?.replace === true,
            user: req.user,
            req,
        });
        res.status(201).json({ message: "Card linked", card });
    } catch (error) {
        sendError(res, error);
    }
};

const revokeMemberCard = async (req, res) => {
    try {
        const card = await svc.revokeCard({
            memberId: req.params.memberId,
            cardId: req.params.cardId,
            reason: req.body?.reason,
            user: req.user,
            req,
        });
        res.json({ message: "Card revoked", card });
    } catch (error) {
        sendError(res, error);
    }
};

const OUTCOME_STATUS = { RECORDED: 201, AWAITING_CHOICE: 202, UNANSWERED: 202, FAILED: 422, CANCELLED: 200 };

/** POST /api/members/card-checkin { code, locationId } — a reader tap. */
const cardCheckIn = async (req, res) => {
    try {
        const locationId = req.body?.locationId;
        if (locationId && !branchGuard(req)(locationId)) {
            return res.status(403).json({ code: "LOCATION_FORBIDDEN", message: "You do not have access to this branch" });
        }
        const result = await svc.tapCard({
            code: req.body?.code,
            locationId,
            user: req.user,
            tenant: req.tenant,
            planFeatures: req.planFeatures,
        });
        const entry = svc.serializeEntry(result.entry, result.member);
        const status = result.deduped ? 200 : (OUTCOME_STATUS[entry.status] || 200);
        return res.status(status).json({
            outcome: entry.status,
            deduped: result.deduped,
            code: entry.status === "FAILED" ? entry.errorCode : undefined,
            message: entry.message,
            entry,
        });
    } catch (error) {
        sendError(res, error);
    }
};

const resolveCardEntry = async (req, res) => {
    try {
        const { entry, member, ok } = await svc.resolveEntry({
            entryId: req.params.entryId,
            key: req.body?.key,
            by: "STAFF",
            user: req.user,
            tenant: req.tenant,
            planFeatures: req.planFeatures,
            canAccessLocation: branchGuard(req),
        });
        const view = svc.serializeEntry(entry, member);
        res.status(ok ? 200 : 422).json({ outcome: view.status, code: ok ? undefined : view.errorCode, message: view.message, entry: view });
    } catch (error) {
        sendError(res, error);
    }
};

const cancelCardEntry = async (req, res) => {
    try {
        const { entry } = await svc.cancelEntry({
            entryId: req.params.entryId,
            user: req.user,
            canAccessLocation: branchGuard(req),
        });
        res.json({ message: "Card tap dismissed", entry: svc.serializeEntry(entry) });
    } catch (error) {
        sendError(res, error);
    }
};

const listCardEntries = async (req, res) => {
    try {
        const locationId = req.query?.locationId;
        if (locationId && !branchGuard(req)(locationId)) {
            return res.status(403).json({ code: "LOCATION_FORBIDDEN", message: "You do not have access to this branch" });
        }
        const entries = await svc.listEntries({
            locationId,
            open: req.query?.open === "1" || req.query?.open === "true",
            limit: req.query?.limit,
        });
        res.json({ entries });
    } catch (error) {
        sendError(res, error);
    }
};

module.exports = {
    listMemberCards,
    issueMemberCard,
    revokeMemberCard,
    cardCheckIn,
    resolveCardEntry,
    cancelCardEntry,
    listCardEntries,
};
