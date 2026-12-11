/**
 * Staff view of a class's waitlist (desk and managers): list the queue, add a
 * member by hand, remove an entry, or hold a seat for one member out of turn.
 * Routes in scheduleRoutes.js; runs in the staff member's tenant context.
 */
const mongoose = require("mongoose");
const Member = require("../models/Member");
const SessionSlot = require("../models/SessionSlot");
const logger = require("../utils/logger");
const { userCanAccessLocation } = require("../utils/locationScope");
const { BookingError } = require("../services/memberApp/booking");
const {
    joinWaitlist,
    removeWaitlistEntry,
    promoteWaitlistEntry,
    listSlotWaitlist,
    entryView,
} = require("../services/memberApp/waitlist");

function sendError(res, error, what) {
    if (error instanceof BookingError) {
        return res.status(error.statusCode).json({ code: error.code, message: error.message, ...error.extra });
    }
    logger.error("schedule", `Waitlist ${what} failed`, { error: error.message });
    return res.status(500).json({ message: "Something went wrong. Try again." });
}

/** The slot, if it exists and the staff member may work its branch; otherwise sends the error. */
async function loadSlotFor(req, res) {
    if (!mongoose.Types.ObjectId.isValid(String(req.params.id || ""))) {
        res.status(404).json({ code: "SLOT_NOT_FOUND", message: "Slot not found" });
        return null;
    }
    const slot = await SessionSlot.findById(req.params.id).select("locationId status startAt capacity bookedCount attendees.memberId").lean();
    if (!slot) {
        res.status(404).json({ code: "SLOT_NOT_FOUND", message: "Slot not found" });
        return null;
    }
    if (req.user.role !== "Owner" && !userCanAccessLocation(req.user, req.tenant, slot.locationId)) {
        res.status(403).json({ code: "LOCATION_FORBIDDEN", message: "You do not have access to this branch" });
        return null;
    }
    return slot;
}

function seatsLeft(slot) {
    return Math.max(0, (Number(slot.capacity) || 0) - (slot.attendees || []).length - (Number(slot.bookedCount) || 0));
}

const getSlotWaitlist = async (req, res) => {
    try {
        const slot = await loadSlotFor(req, res);
        if (!slot) return undefined;
        const entries = await listSlotWaitlist({ slotId: slot._id });
        return res.json({ entries, seatsLeft: seatsLeft(slot) });
    } catch (error) {
        return sendError(res, error, "list");
    }
};

const addToSlotWaitlist = async (req, res) => {
    try {
        const slot = await loadSlotFor(req, res);
        if (!slot) return undefined;
        const memberId = String(req.body?.memberId || "");
        if (!mongoose.Types.ObjectId.isValid(memberId)) {
            return res.status(400).json({ code: "VALIDATION_ERROR", message: "Choose a member." });
        }
        const member = await Member.findById(memberId).select("name status isBlocked").lean();
        if (!member) return res.status(404).json({ code: "MEMBER_NOT_FOUND", message: "Member not found" });
        const { entry, position } = await joinWaitlist({
            tenant: req.tenant,
            member,
            slotId: slot._id,
            isManual: true,
            addedBy: req.user.id,
        });
        return res.status(201).json({ entry: entryView(entry, { rank: position }) });
    } catch (error) {
        return sendError(res, error, "add");
    }
};

const removeFromSlotWaitlist = async (req, res) => {
    try {
        const slot = await loadSlotFor(req, res);
        if (!slot) return undefined;
        const entry = await removeWaitlistEntry({ slotId: slot._id, entryId: req.params.entryId });
        return res.json({ entry: entryView(entry) });
    } catch (error) {
        return sendError(res, error, "remove");
    }
};

const promoteSlotWaitlistEntry = async (req, res) => {
    try {
        const slot = await loadSlotFor(req, res);
        if (!slot) return undefined;
        const entry = await promoteWaitlistEntry({ slotId: slot._id, entryId: req.params.entryId });
        return res.json({ entry: entryView(entry) });
    } catch (error) {
        return sendError(res, error, "promote");
    }
};

module.exports = {
    getSlotWaitlist,
    addToSlotWaitlist,
    removeFromSlotWaitlist,
    promoteSlotWaitlistEntry,
};
