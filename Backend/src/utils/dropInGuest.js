/**
 * Guest records for walk-in drop-ins.
 *
 * A walk-in guest gets a real Member record (status "guest") keyed by phone,
 * the same kind of record the "Add guest" flow creates. Staff can then open
 * their profile, sell them a package later, or add more drop-ins.
 *
 * Lookup and creation are split so a drop-in that fails its own checks
 * (session full, duplicate, …) does not leave an orphan guest behind.
 */
const Member = require("../models/Member");
const sequence = require("./sequence");
// Namespaced (not destructured) so tests can stub them.
const identity = require("./identityUniqueness");
const salesAssignment = require("./salesAssignment");
const coachAssignment = require("./coachAssignment");


function badRequest(message, code) {
    return { status: 400, code, message };
}

/**
 * Resolve the guest side of a drop-in request body ({ guestName, guestPhone }).
 * Returns one of:
 *   { member }                       — phone already belongs to someone in this gym
 *   { pendingGuest: { name, phones, phoneKey } } — new guest, create after checks pass
 *   { error: { status, code, message } }
 */
async function resolveDropInGuest(req) {
    const name = String(req.body?.guestName || "").trim();
    const phone = String(req.body?.guestPhone || "").trim();

    if (!name && !phone) return { error: badRequest("Provide a member or guest name", "GUEST_REQUIRED") };
    if (!name) return { error: badRequest("Guest name is required", "GUEST_NAME_REQUIRED") };
    if (name.length > 120) return { error: badRequest("Guest name is too long", "GUEST_NAME_TOO_LONG") };
    if (!phone) return { error: badRequest("Guest phone number is required", "GUEST_PHONE_REQUIRED") };

    let conflict;
    try {
        conflict = await identity.findPhoneConflict(phone, { for: "member", tenantId: req.user.tenantId });
    } catch (err) {
        if (err.statusCode === 400) return { error: badRequest(err.message, err.code || "INVALID_PHONE") };
        throw err;
    }

    if (conflict.kind === "member" && conflict.doc) {
        const member = await Member.findById(conflict.doc._id);
        if (member) return { member, linkedExisting: true };
    }

    return { pendingGuest: { name, phones: phone, phoneKey: conflict.phoneKey } };
}

/**
 * Create the guest Member record for a drop-in. Guests are gym-wide like members;
 * locationId (the visit's branch) is only kept as the branch they were first added at.
 */
async function createDropInGuest(req, pendingGuest, locationId, maxAttempts = 5) {
    const assignedSales = await salesAssignment.resolveSalesAssignee(
        salesAssignment.SALES_ASSIGNEE_ROLES.includes(req.user.role) ? req.user.id : null
    );
    const coachId = await coachAssignment.resolveCoachAssignee(null);

    const personData = {
        name: pendingGuest.name,
        phones: pendingGuest.phones,
        phoneKey: pendingGuest.phoneKey,
        photo: null,
        source: "Walk in",
        assignedSales,
        current_couch: coachId || null,
        couch_subscription_status: coachId ? "active" : undefined,
        createdLocationId: locationId || null,
        createdBy: req.user.id,
        status: "guest",
        isMember: false,
    };

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
        try {
            personData.systemId = await sequence.nextSystemId();
            return await Member.create(personData);
        } catch (error) {
            if (sequence.isDuplicateKeyError(error, ["systemId"]) && attempt < maxAttempts - 1) continue;
            throw error;
        }
    }
    throw new Error("Failed to allocate a guest ID");
}

module.exports = { resolveDropInGuest, createDropInGuest };
