/**
 * Physical access cards (RFID / NFC) and card-tap check-in.
 *
 * A branch in ACCESS_CARD mode has a reader at the door or the desk. Each tap
 * is logged as a CardEntry and turned into a check-in:
 *
 *   0 options  FAILED, the desk sees why
 *   1 option   checked in right away (resolvedBy AUTO)
 *   2+ options AWAITING_CHOICE: the member's app is asked (push) and the desk
 *              sees the tap; whoever answers first records it. When the
 *              choice window runs out the tap becomes UNANSWERED and only the
 *              desk can still pick or dismiss it.
 *
 * Check-ins run through the same handlers as the desk (open gym, PT, class),
 * so packages, session credits, freezes, visit logs and live events behave
 * exactly as they do for a desk check-in. They run as an internal actor with
 * owner-level branch access: the card endpoints check the branch themselves.
 *
 * Everything here runs inside the gym's tenant context.
 */
const crypto = require("crypto");
const mongoose = require("mongoose");
const AccessCard = require("../../models/AccessCard");
const { normalizeCardCode } = require("../../models/AccessCard");
const CardEntry = require("../../models/CardEntry");
const { OPEN_CARD_ENTRY_STATUSES } = require("../../models/CardEntry");
const Location = require("../../models/Location");
const Member = require("../../models/Member");
const SessionSlot = require("../../models/SessionSlot");
const SlotBooking = require("../../models/SlotBooking");
const { ACTIVE_BOOKING_STATUSES } = require("../../models/SlotBooking");
const { checkInOptions } = require("../../utils/checkInOptions");
const { isMemberRestricted } = require("../../utils/memberRestriction");
const { cairoDayBounds } = require("../../utils/revenueUtils");
const tenantTypeBehavior = require("../../utils/tenantTypeBehavior");
const { publishLive } = require("../../utils/liveEvents");
const audit = require("../../utils/audit");
const memberPush = require("../push/memberPush");
const logger = require("../../utils/logger");
const { tenantDefaultCheckInMode, effectiveCheckInMode } = require("../../utils/checkInMode");

const MINUTE = 60 * 1000;
/** Repeat taps of the same card at the same branch inside this window return the first tap. */
const DEDUPE_WINDOW_MS = 60 * 1000;
/** How long the member's app may answer a multi-option tap. */
const CHOICE_WINDOW_MS = 3 * MINUTE;
/** A booked class is offered from this long before it starts until this long after it ends. */
const CLASS_OPENS_BEFORE_MS = 30 * MINUTE;
const CLASS_CLOSES_AFTER_MS = 30 * MINUTE;

class CardError extends Error {
    constructor(statusCode, code, message, extra = {}) {
        super(message);
        this.statusCode = statusCode;
        this.code = code;
        this.extra = extra;
    }
}

const isId = (value) => mongoose.Types.ObjectId.isValid(String(value || ""));
const idStr = (value) => (value ? String(value._id || value) : null);

// ─── Cards ────────────────────────────────────────────────────────────────────

function serializeCard(card) {
    if (!card) return null;
    return {
        _id: card._id,
        code: card.code,
        memberId: card.memberId,
        status: card.status,
        issuedAt: card.issuedAt,
        issuedBy: card.issuedBy || null,
        revokedAt: card.revokedAt || null,
        revokedBy: card.revokedBy || null,
        revokeReason: card.revokeReason || "",
    };
}

async function loadMemberOr404(memberId) {
    if (!isId(memberId)) throw new CardError(404, "MEMBER_NOT_FOUND", "Member not found");
    const member = await Member.findById(memberId).select("name systemId memberId").lean();
    if (!member) throw new CardError(404, "MEMBER_NOT_FOUND", "Member not found");
    return member;
}

async function listCards(memberId) {
    await loadMemberOr404(memberId);
    const cards = await AccessCard.find({ memberId }).sort({ issuedAt: -1 }).lean();
    return cards.map(serializeCard);
}

/** A random 10-character card number, for gyms that print their own cards. */
function generateCardCode() {
    return crypto.randomBytes(5).toString("hex").toUpperCase();
}

/**
 * Link a card to a member. `code` is what the reader sends; without one a
 * number is generated. A member keeps one active card: pass replace=true to
 * revoke the current one in the same step (lost card).
 */
async function issueCard({ memberId, code, replace = false, user, req = null, now = new Date() }) {
    const member = await loadMemberOr404(memberId);
    const cardCode = code == null || String(code).trim() === "" ? generateCardCode() : normalizeCardCode(code);
    if (cardCode.length < 4 || cardCode.length > 128 || !/^[A-Z0-9:_-]+$/.test(cardCode)) {
        throw new CardError(400, "INVALID_CARD_CODE", "Card number must be 4–128 letters, digits, ':' '_' or '-'");
    }

    const taken = await AccessCard.findOne({ code: cardCode }).select("memberId status").lean();
    if (taken) {
        throw new CardError(409, "CARD_CODE_TAKEN", taken.status === "ACTIVE"
            ? "This card is already linked to a member"
            : "This card was used before and revoked. Use a new card.");
    }

    const current = await AccessCard.findOne({ memberId, status: "ACTIVE" });
    if (current && !replace) {
        throw new CardError(409, "MEMBER_HAS_ACTIVE_CARD", "This member already has an active card. Revoke it first.", {
            card: serializeCard(current),
        });
    }
    if (current) {
        await revokeCardDoc(current, { user, reason: "Replaced by a new card", req, now });
    }

    let card;
    try {
        card = await AccessCard.create({
            code: cardCode,
            memberId,
            status: "ACTIVE",
            issuedAt: now,
            issuedBy: user?.id || null,
        });
    } catch (error) {
        if (error?.code === 11000) {
            const onCode = /code/.test(String(error.message || ""));
            throw new CardError(409, onCode ? "CARD_CODE_TAKEN" : "MEMBER_HAS_ACTIVE_CARD", onCode
                ? "This card is already linked to a member"
                : "This member already has an active card. Revoke it first.");
        }
        throw error;
    }

    await audit.writeAudit({
        action: "access_card_issued",
        actor: user?.id,
        actorRole: user?.role,
        targetType: "member",
        targetId: memberId,
        meta: { cardId: String(card._id), code: card.code, memberName: member.name },
        req,
    });
    return serializeCard(card);
}

async function revokeCardDoc(card, { user, reason, req, now = new Date() }) {
    card.status = "REVOKED";
    card.revokedAt = now;
    card.revokedBy = user?.id || null;
    card.revokeReason = String(reason || "").trim().slice(0, 300);
    await card.save();
    await audit.writeAudit({
        action: "access_card_revoked",
        actor: user?.id,
        actorRole: user?.role,
        targetType: "member",
        targetId: card.memberId,
        meta: { cardId: String(card._id), code: card.code, reason: card.revokeReason },
        req,
    });
    return card;
}

async function revokeCard({ memberId, cardId, reason, user, req = null, now = new Date() }) {
    if (!isId(memberId) || !isId(cardId)) throw new CardError(404, "CARD_NOT_FOUND", "Card not found");
    const card = await AccessCard.findOne({ _id: cardId, memberId });
    if (!card) throw new CardError(404, "CARD_NOT_FOUND", "Card not found");
    if (card.status === "REVOKED") throw new CardError(409, "CARD_ALREADY_REVOKED", "This card is already revoked");
    await revokeCardDoc(card, { user, reason, req, now });
    return serializeCard(card);
}

// ─── Entries ──────────────────────────────────────────────────────────────────

function serializeEntry(entry, member = null) {
    if (!entry) return null;
    const m = member || (entry.memberId && typeof entry.memberId === "object" && entry.memberId.name !== undefined
        ? entry.memberId
        : null);
    return {
        _id: entry._id,
        memberId: m ? m._id : entry.memberId || null,
        member: m ? {
            _id: m._id,
            name: m.name || "",
            systemId: m.systemId ?? null,
            memberId: m.memberId ?? null,
            photo: m.photo || null,
        } : null,
        cardId: entry.cardId || null,
        code: entry.code || "",
        locationId: entry.locationId,
        tappedAt: entry.tappedAt,
        status: entry.status,
        options: (entry.options || []).map((o) => ({
            key: o.key,
            type: o.type,
            slotId: o.slotId || null,
            activityType: o.activityType || null,
            title: o.title || "",
            startAt: o.startAt || null,
        })),
        chosenKey: entry.chosenKey || null,
        resolvedBy: entry.resolvedBy || null,
        resolvedAt: entry.resolvedAt || null,
        expiresAt: entry.expiresAt || null,
        errorCode: entry.errorCode || null,
        message: entry.message || "",
        dismissedAt: entry.dismissedAt || null,
    };
}

function announce(tenantId, entry, member) {
    publishLive(tenantId, {
        type: "card-tap",
        message: member?.name
            ? `${member.name} · card tap · ${entry.status}`
            : `Card tap · ${entry.status}`,
        memberName: member?.name || null,
        systemId: member?.systemId ?? null,
        locationId: idStr(entry.locationId),
        entry: serializeEntry(entry, member),
    });
}

/** Open choices past their window become UNANSWERED (the desk may still answer). */
async function expireStaleEntries(now = new Date()) {
    const res = await CardEntry.updateMany(
        { status: "AWAITING_CHOICE", expiresAt: { $lte: now }, resolving: { $ne: true } },
        { $set: { status: "UNANSWERED" } }
    );
    return res.modifiedCount || 0;
}

// ─── Options ──────────────────────────────────────────────────────────────────

function openGymKey(activityType) {
    return !activityType || activityType === "gym" ? "OPEN_GYM" : `OPEN_GYM:${activityType}`;
}

/** Classes the member booked at this branch that are open for check-in now. */
async function bookedClassOptions(member, locationId, now) {
    const bookings = await SlotBooking.find({
        memberId: member._id,
        locationId,
        active: true,
        status: { $in: ACTIVE_BOOKING_STATUSES },
        startAt: { $lte: new Date(now.getTime() + CLASS_OPENS_BEFORE_MS) },
        endAt: { $gte: new Date(now.getTime() - CLASS_CLOSES_AFTER_MS) },
    }).sort({ startAt: 1 }).limit(10).lean();
    if (!bookings.length) return [];

    const slots = await SessionSlot.find({ _id: { $in: bookings.map((b) => b.slotId) } })
        .select("status attendees.memberId")
        .lean();
    const bySlot = new Map(slots.map((s) => [String(s._id), s]));
    const options = [];
    for (const booking of bookings) {
        const slot = bySlot.get(String(booking.slotId));
        if (!slot || slot.status === "cancelled") continue;
        if ((slot.attendees || []).some((a) => String(a.memberId) === String(member._id))) continue;
        options.push({
            key: `CLASS:${booking.slotId}`,
            type: "CLASS",
            slotId: booking.slotId,
            title: booking.sessionName || "Class",
            startAt: booking.startAt,
        });
    }
    return options;
}

/**
 * Everything this member could check in for at this branch right now.
 * Returns { options, failure } where failure explains an empty list.
 */
async function computeCardOptions(member, { locationId, planFeatures, now = new Date(), tenantId }) {
    if (isMemberRestricted(member)) {
        return { options: [], failure: { code: "MEMBER_RESTRICTED", message: "This member is blocked or suspended" } };
    }
    const ptEnabled = Array.isArray(planFeatures) ? planFeatures.includes("pt_tracking") : true;
    const sessionsEnabled = await tenantTypeBehavior.tenantAllowsSessions(tenantId);

    const options = sessionsEnabled ? await bookedClassOptions(member, locationId, now) : [];
    const desk = checkInOptions(member, {
        now,
        dayStart: cairoDayBounds().start,
        ptEnabled,
        sessionsEnabled: false,
        locationId,
    });
    for (const pkg of desk.packages || []) {
        options.push({
            key: openGymKey(pkg.activityType),
            type: "OPEN_GYM",
            activityType: pkg.activityType || "gym",
            title: pkg.packageName || "Open gym",
        });
    }
    if (desk.pt) {
        options.push({ key: "PT", type: "PT", title: "PT session" });
    }
    if (!options.length) {
        return { options, failure: { code: "NO_CHECKIN_OPTIONS", message: "No active package, PT or booked class for this branch right now" } };
    }
    return { options, failure: null };
}

// ─── Running a check-in ───────────────────────────────────────────────────────

/** Calls an Express check-in handler in-process and returns { status, body }. */
function invokeHandler(handler, req) {
    return new Promise((resolve) => {
        let done = false;
        const finish = (result) => {
            if (done) return;
            done = true;
            resolve(result);
        };
        const res = {
            statusCode: 200,
            status(code) { this.statusCode = code; return this; },
            json(body) { finish({ status: this.statusCode, body }); return this; },
            send(body) { finish({ status: this.statusCode, body }); return this; },
            set() { return this; },
            setHeader() { return this; },
        };
        Promise.resolve()
            .then(() => handler(req, res, (err) => finish({ status: 500, body: { message: err?.message || "Check-in failed" } })))
            .then(() => finish({ status: 500, body: { message: "Check-in did not answer" } }))
            .catch((err) => finish({ status: 500, body: { message: err?.message || "Check-in failed" } }));
    });
}

/**
 * The actor check-ins run as: the staff member who tapped or picked, with
 * owner-level branch access (the card endpoints already checked the branch).
 */
function internalActor({ userId, tenantId }) {
    return {
        id: userId ? String(userId) : null,
        _id: userId || null,
        role: "Owner",
        tenantId: String(tenantId),
        featureAccess: { grants: [], revokes: [] },
        cardCheckInActor: true,
    };
}

async function runOptionCheckIn(option, { member, locationId, actorUserId, tenantId, tenant, planFeatures }) {
    // Lazy: the controllers are large and load most of the app.
    const { checkInMember } = require("../../controllers/memberController");
    const { checkInToSlot } = require("../../controllers/classCheckInController");
    const base = {
        user: internalActor({ userId: actorUserId, tenantId }),
        tenant: tenant || null,
        planFeatures: Array.isArray(planFeatures) ? planFeatures : null,
        cardCheckIn: true,
        headers: {},
        method: "POST",
        query: {},
    };
    if (option.type === "CLASS") {
        return invokeHandler(checkInToSlot, {
            ...base,
            params: { id: String(option.slotId) },
            body: { member: String(member._id) },
        });
    }
    return invokeHandler(checkInMember, {
        ...base,
        params: { memberId: String(member._id) },
        body: {
            type: option.type === "PT" ? "pt" : (option.activityType || "gym"),
            locationId: String(locationId),
        },
    });
}

function settleFromResult(entry, option, result, { resolvedBy, userId, now }) {
    entry.chosenKey = option.key;
    entry.resolvedBy = resolvedBy;
    entry.resolvedByUser = resolvedBy === "MEMBER" ? null : userId || null;
    entry.resolvedAt = now;
    entry.resolving = false;
    if (result.status >= 200 && result.status < 300) {
        entry.status = "RECORDED";
        entry.errorCode = null;
        entry.message = result.body?.message || "Check-in recorded";
        return true;
    }
    entry.status = "FAILED";
    entry.errorCode = result.body?.code || "CHECKIN_REFUSED";
    entry.message = result.body?.message || "Check-in was refused";
    return false;
}

// ─── Tap ──────────────────────────────────────────────────────────────────────

async function loadCardLocation(locationId, tenantId = null) {
    if (!isId(locationId)) throw new CardError(400, "INVALID_LOCATION", "Choose the branch this reader is at");
    const location = await Location.findById(locationId).select("name checkInMode tenantId").lean();
    if (!location) throw new CardError(404, "LOCATION_NOT_FOUND", "Location not found");
    const defaultMode = await tenantDefaultCheckInMode(location.tenantId || tenantId);
    if (effectiveCheckInMode(location, defaultMode) !== "ACCESS_CARD") {
        throw new CardError(409, "CHECKIN_MODE_NOT_ACCESS_CARD", "This branch uses QR check-in, not access cards");
    }
    return location;
}

/**
 * A card was tapped at a branch reader.
 * Returns { entry, member, deduped, outcome } and never throws for a refused
 * check-in (that is a FAILED entry); it throws CardError for bad requests.
 */
async function tapCard({ code, locationId, user, tenant, planFeatures, now = new Date() }) {
    const cardCode = normalizeCardCode(code);
    if (!cardCode) throw new CardError(400, "CARD_CODE_REQUIRED", "Card number is required");
    const location = await loadCardLocation(locationId, user?.tenantId);
    const tenantId = user.tenantId;
    await expireStaleEntries(now);

    const card = await AccessCard.findOne({ code: cardCode }).lean();
    const fail = async (errorCode, message, extra = {}) => {
        const entry = await CardEntry.create({
            code: cardCode,
            locationId,
            tappedBy: user.id || null,
            tappedAt: now,
            status: "FAILED",
            errorCode,
            message,
            resolvedAt: now,
            ...extra,
        });
        return entry;
    };

    if (!card || card.status !== "ACTIVE") {
        const entry = await fail(
            card ? "CARD_REVOKED" : "CARD_UNKNOWN",
            card ? "This card was revoked" : "This card is not linked to any member",
            card ? { cardId: card._id, memberId: card.memberId } : {}
        );
        const member = card ? await Member.findById(card.memberId).select("name systemId memberId photo").lean() : null;
        announce(tenantId, entry, member);
        return { entry, member, deduped: false, outcome: "FAILED" };
    }

    // The same card tapped again within a minute at this branch, or a choice still waiting.
    const recent = await CardEntry.findOne({
        $or: [
            { cardId: card._id, locationId, tappedAt: { $gte: new Date(now.getTime() - DEDUPE_WINDOW_MS) } },
            { memberId: card.memberId, status: "AWAITING_CHOICE", expiresAt: { $gt: now } },
        ],
    }).sort({ tappedAt: -1 });
    if (recent) {
        const member = await Member.findById(card.memberId).select("name systemId memberId photo").lean();
        return { entry: recent, member, deduped: true, outcome: recent.status };
    }

    const member = await Member.findById(card.memberId).populate("subscriptions.package");
    if (!member) {
        const entry = await fail("MEMBER_NOT_FOUND", "The member on this card no longer exists", { cardId: card._id });
        announce(tenantId, entry, null);
        return { entry, member: null, deduped: false, outcome: "FAILED" };
    }
    const memberView = { _id: member._id, name: member.name, systemId: member.systemId, memberId: member.memberId, photo: member.photo };

    const { options, failure } = await computeCardOptions(member, { locationId, planFeatures, now, tenantId });
    if (failure) {
        const entry = await fail(failure.code, failure.message, { cardId: card._id, memberId: member._id });
        announce(tenantId, entry, memberView);
        return { entry, member: memberView, deduped: false, outcome: "FAILED" };
    }

    const entry = new CardEntry({
        memberId: member._id,
        cardId: card._id,
        code: cardCode,
        locationId,
        tappedBy: user.id || null,
        tappedAt: now,
        options,
    });

    if (options.length === 1) {
        const result = await runOptionCheckIn(options[0], {
            member, locationId, actorUserId: user.id, tenantId, tenant, planFeatures,
        });
        settleFromResult(entry, options[0], result, { resolvedBy: "AUTO", userId: user.id, now });
        await entry.save();
        announce(tenantId, entry, memberView);
        return { entry, member: memberView, deduped: false, outcome: entry.status };
    }

    entry.status = "AWAITING_CHOICE";
    entry.expiresAt = new Date(now.getTime() + CHOICE_WINDOW_MS);
    entry.message = "Waiting for the member to choose";
    await entry.save();
    announce(tenantId, entry, memberView);
    memberPush.notifyMember(member._id, "checkin_choice", { entryId: entry._id, location: location.name || "" });
    return { entry, member: memberView, deduped: false, outcome: "AWAITING_CHOICE" };
}

// ─── Resolve / cancel ─────────────────────────────────────────────────────────

/**
 * Turn an open tap into a check-in for the chosen option.
 * by "MEMBER": only the member's own tap, only while AWAITING_CHOICE.
 * by "STAFF":  AWAITING_CHOICE or UNANSWERED, at a branch the caller may use.
 */
async function resolveEntry({ entryId, key, by, memberId = null, user = null, tenant, planFeatures, canAccessLocation, now = new Date() }) {
    if (!isId(entryId)) throw new CardError(404, "ENTRY_NOT_FOUND", "Card tap not found");
    const chosen = String(key || "").trim();
    if (!chosen) throw new CardError(400, "CHOICE_REQUIRED", "Choose what to check in for");
    await expireStaleEntries(now);

    const filter = { _id: entryId };
    if (by === "MEMBER") filter.memberId = memberId;
    const existing = await CardEntry.findOne(filter).lean();
    if (!existing) throw new CardError(404, "ENTRY_NOT_FOUND", "Card tap not found");
    if (by === "STAFF" && canAccessLocation && !canAccessLocation(existing.locationId)) {
        throw new CardError(403, "LOCATION_FORBIDDEN", "You do not have access to this branch");
    }
    const allowed = by === "MEMBER" ? ["AWAITING_CHOICE"] : OPEN_CARD_ENTRY_STATUSES;
    if (!allowed.includes(existing.status)) {
        throw new CardError(409, "ENTRY_NOT_OPEN", existing.status === "UNANSWERED"
            ? "This choice timed out. Ask the front desk to check you in."
            : "This card tap was already handled", { entry: serializeEntry(existing) });
    }
    const option = (existing.options || []).find((o) => o.key === chosen);
    if (!option) throw new CardError(400, "INVALID_CHOICE", "That option is not available for this tap");

    // Claim it: the member's phone and the desk may answer at the same moment.
    const entry = await CardEntry.findOneAndUpdate(
        { ...filter, status: { $in: allowed }, resolving: { $ne: true } },
        { $set: { resolving: true } },
        { new: true }
    );
    if (!entry) throw new CardError(409, "ENTRY_NOT_OPEN", "This card tap was already handled");

    let result;
    try {
        const member = await Member.findById(entry.memberId).populate("subscriptions.package");
        if (!member) {
            result = { status: 404, body: { code: "MEMBER_NOT_FOUND", message: "Member not found" } };
        } else {
            result = await runOptionCheckIn(option, {
                member,
                locationId: entry.locationId,
                actorUserId: by === "STAFF" ? user?.id : entry.tappedBy,
                tenantId: tenant?._id || user?.tenantId,
                tenant,
                planFeatures,
            });
        }
    } catch (error) {
        result = { status: 500, body: { message: error.message } };
    }
    settleFromResult(entry, option, result, { resolvedBy: by, userId: user?.id, now });
    await entry.save();
    const member = await Member.findById(entry.memberId).select("name systemId memberId photo").lean();
    announce(tenant?._id || user?.tenantId, entry, member);
    if (result.status >= 400) {
        logger.info("card-checkin", "chosen card check-in was refused", {
            entryId: String(entry._id), code: entry.errorCode,
        });
    }
    return { entry, member, ok: entry.status === "RECORDED" };
}

/** The desk dismisses a tap: open ones become CANCELLED, failed ones are hidden. */
async function cancelEntry({ entryId, user, canAccessLocation, now = new Date() }) {
    if (!isId(entryId)) throw new CardError(404, "ENTRY_NOT_FOUND", "Card tap not found");
    await expireStaleEntries(now);
    const existing = await CardEntry.findById(entryId);
    if (!existing) throw new CardError(404, "ENTRY_NOT_FOUND", "Card tap not found");
    if (canAccessLocation && !canAccessLocation(existing.locationId)) {
        throw new CardError(403, "LOCATION_FORBIDDEN", "You do not have access to this branch");
    }
    if (existing.status === "FAILED") {
        existing.dismissedAt = now;
        await existing.save();
        return { entry: existing };
    }
    const entry = await CardEntry.findOneAndUpdate(
        { _id: entryId, status: { $in: OPEN_CARD_ENTRY_STATUSES }, resolving: { $ne: true } },
        {
            $set: {
                status: "CANCELLED",
                resolvedBy: "STAFF",
                resolvedByUser: user?.id || null,
                resolvedAt: now,
                message: "Dismissed by the front desk",
            },
        },
        { new: true }
    );
    if (!entry) throw new CardError(409, "ENTRY_NOT_OPEN", "This card tap was already handled");
    const member = entry.memberId ? await Member.findById(entry.memberId).select("name systemId memberId photo").lean() : null;
    announce(user?.tenantId, entry, member);
    return { entry };
}

// ─── Lists ────────────────────────────────────────────────────────────────────

const MEMBER_CARD_FIELDS = "name systemId memberId photo";

/** Today's taps at a branch (newest first); `open` = only those the desk still has to act on. */
async function listEntries({ locationId, open = false, limit = 50, now = new Date() }) {
    if (!isId(locationId)) throw new CardError(400, "INVALID_LOCATION", "Choose a branch");
    await expireStaleEntries(now);
    const filter = { locationId, tappedAt: { $gte: cairoDayBounds().start } };
    if (open) {
        filter.$or = [
            { status: { $in: OPEN_CARD_ENTRY_STATUSES } },
            { status: "FAILED", dismissedAt: null },
        ];
    }
    const rows = await CardEntry.find(filter)
        .sort({ tappedAt: -1 })
        .limit(Math.min(Math.max(Number(limit) || 50, 1), 200))
        .populate("memberId", MEMBER_CARD_FIELDS)
        .lean();
    return rows.map((row) => serializeEntry(row));
}

/** The member's taps still waiting for their answer. */
async function pendingForMember(memberId, now = new Date()) {
    await expireStaleEntries(now);
    const rows = await CardEntry.find({ memberId, status: "AWAITING_CHOICE", expiresAt: { $gt: now } })
        .sort({ tappedAt: -1 })
        .limit(5)
        .lean();
    const locations = await Location.find({ _id: { $in: rows.map((r) => r.locationId) } }).select("name").lean();
    const names = new Map(locations.map((l) => [String(l._id), l.name]));
    return rows.map((row) => ({
        ...serializeEntry(row),
        locationName: names.get(String(row.locationId)) || "",
    }));
}

module.exports = {
    CardError,
    DEDUPE_WINDOW_MS,
    CHOICE_WINDOW_MS,
    serializeCard,
    serializeEntry,
    generateCardCode,
    listCards,
    issueCard,
    revokeCard,
    computeCardOptions,
    tapCard,
    resolveEntry,
    cancelEntry,
    listEntries,
    pendingForMember,
    expireStaleEntries,
    invokeHandler,
};
