const mongoose = require("mongoose");
const DropIn = require("../models/DropIn");
const SessionSlot = require("../models/SessionSlot");
const Member = require("../models/Member");
const Location = require("../models/Location");
const Tenant = require("../models/Tenant");
const {
    allowsOpenGymDropIns,
    allowsSessionDropIns,
} = require("../utils/tenantTypeBehavior");
const {
    getTenantDropInDefaults,
    resolveOpenGymDropInPrice,
    resolveSessionDropInPrice,
    asMoney,
} = require("../utils/dropInPricing");
const { packageListLocationFilter } = require("../utils/packageLocationEligibility");
const { publishLive } = require("../utils/liveEvents");
const { findMemberByIdentifier } = require("../utils/memberLookup");
const { cairoDayBounds } = require("../utils/revenueUtils");
const { resolveDropInSeller } = require("../utils/salesCredit");
const { resolveDropInGuest, createDropInGuest } = require("../utils/dropInGuest");
const {
    hasActiveBooking, markBookingAttended, findPrepaidDropIn, secureDeskPaidSeat, BookingError,
} = require("../services/memberApp/booking");
const { slotCheckInState } = require("../utils/classCheckIn");
const SlotBooking = require("../models/SlotBooking");
const { fulfilDropInOrder } = require("../services/memberApp/orders");

async function loadTenantForDropIns(tenantId) {
    return Tenant.findById(tenantId)
        .select("tenantTypeId")
        .populate("tenantTypeId", "key behavior")
        .lean();
}

async function assertOpenGymDropIns(req) {
    const tenant = await loadTenantForDropIns(req.user.tenantId);
    if (!allowsOpenGymDropIns(tenant)) {
        return {
            status: 403,
            code: "OPEN_GYM_DROPINS_DISABLED",
            message: "Open-gym drop-ins are not available for this gym type",
        };
    }
    return null;
}

async function assertSessionDropIns(req) {
    const tenant = await loadTenantForDropIns(req.user.tenantId);
    if (!allowsSessionDropIns(tenant)) {
        return {
            status: 403,
            code: "SESSION_DROPINS_DISABLED",
            message: "Session drop-ins are not available for this gym type",
        };
    }
    return null;
}

/** Pricing/list endpoints: allow if either open-gym or session drop-ins are enabled. */
async function assertAnyDropIns(req) {
    const tenant = await loadTenantForDropIns(req.user.tenantId);
    if (!allowsOpenGymDropIns(tenant) && !allowsSessionDropIns(tenant)) {
        return {
            status: 403,
            code: "DROPINS_DISABLED",
            message: "Drop-ins are not available for this gym type",
        };
    }
    return null;
}

function dropInPersonPayload(member) {
    if (!member) return null;
    return { _id: member._id, name: member.name, systemId: member.systemId, status: member.status };
}

function paymentMethodOrDefault(value) {
    const key = String(value || "cash").toLowerCase();
    return ["cash", "card", "wallet"].includes(key) ? key : "cash";
}

const getDropInPricing = async (req, res) => {
    try {
        const blocked = await assertAnyDropIns(req);
        if (blocked) return res.status(blocked.status).json(blocked);

        const defaults = await getTenantDropInDefaults(req.user.tenantId);
        // Sale screens need every price; the pricing page asks for the navbar branch only.
        const branchOnly = req.query.branchOnly === "true";
        const branchClause = branchOnly && req.locationFilter?.locationId;
        const locations = await Location.find(branchClause ? { _id: branchClause } : {})
            .select("name locationId openGymDropInPrice")
            .sort({ name: 1 })
            .lean();
        const Session = require("../models/Session");
        const sessions = await Session.find({ isActive: true, ...(branchOnly ? packageListLocationFilter(req) : {}) })
            .select("name allowDropIn dropInPrice")
            .sort({ name: 1 })
            .lean();

        res.json({
            defaults,
            openGym: locations.map((loc) => ({
                locationId: loc._id,
                name: loc.name,
                code: loc.locationId,
                openGymDropInPrice: loc.openGymDropInPrice,
                resolvedPrice: loc.openGymDropInPrice == null
                    ? defaults.defaultOpenGymDropInPrice
                    : asMoney(loc.openGymDropInPrice),
                source: loc.openGymDropInPrice == null ? "default" : "branch",
            })),
            sessions: sessions.map((cls) => ({
                sessionId: cls._id,
                name: cls.name,
                allowDropIn: cls.allowDropIn !== false,
                dropInPrice: cls.dropInPrice,
                resolvedPrice: cls.dropInPrice == null
                    ? defaults.defaultSessionDropInPrice
                    : asMoney(cls.dropInPrice),
                source: cls.dropInPrice == null ? "default" : "session",
            })),
        });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

const updateDropInDefaults = async (req, res) => {
    try {
        const blocked = await assertAnyDropIns(req);
        if (blocked) return res.status(blocked.status).json(blocked);

        const tenant = await Tenant.findById(req.user.tenantId);
        if (!tenant) return res.status(404).json({ message: "Tenant not found" });
        if (!tenant.settings) tenant.settings = {};

        if (req.body.defaultSessionDropInPrice !== undefined) {
            tenant.settings.defaultSessionDropInPrice = asMoney(req.body.defaultSessionDropInPrice, 0);
        }
        if (req.body.defaultOpenGymDropInPrice !== undefined) {
            tenant.settings.defaultOpenGymDropInPrice = asMoney(req.body.defaultOpenGymDropInPrice, 0);
        }
        tenant.markModified("settings");
        await tenant.save();

        res.json({
            message: "Drop-in defaults updated",
            defaults: {
                defaultSessionDropInPrice: tenant.settings.defaultSessionDropInPrice,
                defaultOpenGymDropInPrice: tenant.settings.defaultOpenGymDropInPrice,
            },
        });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

const updateBranchOpenGymPrice = async (req, res) => {
    try {
        const blocked = await assertOpenGymDropIns(req);
        if (blocked) return res.status(blocked.status).json(blocked);

        const location = await Location.findById(req.params.locationId);
        if (!location) return res.status(404).json({ message: "Branch not found" });

        if (req.body.openGymDropInPrice === null || req.body.openGymDropInPrice === "") {
            location.openGymDropInPrice = null;
        } else {
            location.openGymDropInPrice = asMoney(req.body.openGymDropInPrice, 0);
        }
        await location.save();

        const resolved = await resolveOpenGymDropInPrice(req.user.tenantId, location._id);
        res.json({
            message: "Branch open-gym drop-in price updated",
            location: {
                id: location._id,
                name: location.name,
                openGymDropInPrice: location.openGymDropInPrice,
                resolvedPrice: resolved.price,
                source: resolved.source,
            },
        });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

async function resolveMember(identifier) {
    if (!identifier) return null;
    return findMemberByIdentifier(identifier);
}

/**
 * Who the drop-in is for: an existing member/guest (by id, or by the guest's
 * phone) or a new guest to create once the drop-in passes its checks.
 */
async function resolveDropInPerson(req) {
    if (req.body.memberId || req.body.identifier) {
        const member = await resolveMember(req.body.memberId || req.body.identifier);
        if (!member) return { error: { status: 404, message: "Member not found" } };
        return { member };
    }
    const guest = await resolveDropInGuest(req);
    if (guest.error) return guest;
    return { member: guest.member || null, pendingGuest: guest.pendingGuest || null, linkedExisting: Boolean(guest.linkedExisting) };
}

const recordOpenGymDropIn = async (req, res) => {
    try {
        const blocked = await assertOpenGymDropIns(req);
        if (blocked) return res.status(blocked.status).json(blocked);

        const locationId = req.body.locationId || req.locationScope?.locationId;
        if (!locationId) {
            return res.status(400).json({ message: "Select a branch for this drop-in" });
        }

        const priced = await resolveOpenGymDropInPrice(req.user.tenantId, locationId);
        if (priced.error) return res.status(404).json({ message: priced.error });

        const amount = req.body.amount != null && req.body.amount !== ""
            ? asMoney(req.body.amount, priced.price)
            : priced.price;

        const person = await resolveDropInPerson(req);
        if (person.error) return res.status(person.error.status).json(person.error);
        let member = person.member;

        // One open-gym drop-in per member per branch per day
        if (member) {
            const { start, end } = cairoDayBounds();
            const existing = await DropIn.findOne({
                kind: "open_gym",
                memberId: member._id,
                locationId,
                createdAt: { $gte: start, $lte: end },
            }).select("_id").lean();
            if (existing) {
                return res.status(409).json({
                    code: "OPEN_GYM_DROPIN_EXISTS",
                    message: "This member already has an open-gym drop-in at this branch today",
                });
            }
        }

        // Decide the seller before a new guest gets the default sales manager as rep.
        const soldBy = await resolveDropInSeller(req.user, member);
        let guestCreated = false;
        if (!member && person.pendingGuest) {
            member = await createDropInGuest(req, person.pendingGuest, locationId);
            guestCreated = true;
        }

        const dropIn = await DropIn.create({
            kind: "open_gym",
            locationId,
            memberId: member?._id || null,
            memberName: member?.name || "",
            guestName: "",
            amount,
            listPrice: priced.price,
            paymentMethod: paymentMethodOrDefault(req.body.paymentMethod),
            note: String(req.body.note || "").trim().slice(0, 300),
            createdBy: req.user.id,
            soldBy,
        });

        if (member) {
            member.userlog.push({
                type: "other",
                text: `Open gym drop-in · ${amount} · ${paymentMethodOrDefault(req.body.paymentMethod)}`,
                createdBy: req.user.id,
                locationId,
            });
            await member.save();
        }

        publishLive(req.user.tenantId, {
            type: "drop-in",
            message: `${member?.name || "Guest"} open gym drop-in`,
            dropInId: dropIn._id,
        });

        res.status(201).json({
            message: "Open gym drop-in recorded",
            dropIn,
            member: dropInPersonPayload(member),
            guestCreated,
            linkedExisting: Boolean(person.linkedExisting),
        });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

const recordSessionDropIn = async (req, res) => {
    try {
        const blocked = await assertSessionDropIns(req);
        if (blocked) return res.status(blocked.status).json(blocked);

        const slotId = req.body.slotId;
        if (!slotId) return res.status(400).json({ message: "slotId is required" });

        const slot = await SessionSlot.findById(slotId);
        if (!slot || slot.status !== "scheduled") {
            return res.status(404).json({ message: "Slot not found" });
        }

        const priced = await resolveSessionDropInPrice(req.user.tenantId, slot.sessionId);
        if (priced.error) {
            return res.status(priced.code === "DROP_IN_DISABLED" ? 409 : 404).json({
                code: priced.code,
                message: priced.error,
            });
        }

        const amount = req.body.amount != null && req.body.amount !== ""
            ? asMoney(req.body.amount, priced.price)
            : priced.price;

        const person = await resolveDropInPerson(req);
        if (person.error) return res.status(person.error.status).json(person.error);
        let member = person.member;

        if (member) {
            const already = (slot.attendees || []).some(
                (a) => String(a.memberId) === String(member._id)
            );
            if (already) {
                return res.status(409).json({ message: "This member is already on the slot" });
            }
        }

        // Seats held by app bookings count as taken, except the one this person booked.
        const ownBooking = member ? await hasActiveBooking({ slotId: slot._id, memberId: member._id }) : false;
        const seatsTaken = (slot.attendees || []).length + (Number(slot.bookedCount) || 0) - (ownBooking ? 1 : 0);
        if (seatsTaken >= slot.capacity) {
            return res.status(409).json({
                code: "SLOT_FULL",
                message: "This slot has no remaining spots",
            });
        }

        // Paid already (by card or at the desk): never charge twice. They check in from the class.
        if (ownBooking && await findPrepaidDropIn({ slotId: slot._id, memberId: member._id })) {
            return res.status(409).json({
                code: "ALREADY_PAID",
                message: "This member already paid for this class. Check them in from the class when check-in opens.",
            });
        }

        // Paying for a booked class, or for one whose check-in hasn't opened, only secures the
        // place. Only a walk-in to a class open for check-in (or an ended class) goes straight in.
        const now = new Date();
        const booked = ownBooking && await SlotBooking.exists({ slotId: slot._id, memberId: member._id, active: true });
        const payOnly = now < new Date(slot.endAt) && (booked || now < slotCheckInState(req.user, slot, now).opensAt);
        if (payOnly) {
            const soldBy = await resolveDropInSeller(req.user, member);
            let guestCreated = false;
            if (!member && person.pendingGuest) {
                member = await createDropInGuest(req, person.pendingGuest, slot.locationId);
                guestCreated = true;
            }
            const sessionName = priced.session?.name || "session";
            const seat = await secureDeskPaidSeat({ slot, member, sessionName, now });
            let dropIn;
            try {
                dropIn = await DropIn.create({
                    kind: "session",
                    locationId: slot.locationId,
                    memberId: member._id,
                    memberName: member.name || "",
                    guestName: "",
                    sessionId: slot.sessionId,
                    slotId: slot._id,
                    amount,
                    listPrice: priced.price,
                    paymentMethod: paymentMethodOrDefault(req.body.paymentMethod),
                    note: String(req.body.note || "").trim().slice(0, 300),
                    createdBy: req.user.id,
                    soldBy,
                });
            } catch (err) {
                await seat.undo();
                throw err;
            }
            if (seat.orderId) await fulfilDropInOrder({ orderId: seat.orderId, dropInId: dropIn._id, userId: req.user.id });

            member.userlog.push({
                type: "other",
                text: `Session drop-in paid · ${sessionName} · ${amount}`,
                createdBy: req.user.id,
                locationId: slot.locationId,
                sessionId: slot.sessionId,
                sessionName,
            });
            await member.save();

            publishLive(req.user.tenantId, {
                type: "drop-in",
                message: `${member.name || "Guest"} paid for ${sessionName}`,
                dropInId: dropIn._id,
                slotId: slot._id,
            });
            return res.status(201).json({
                message: "Payment recorded. The place is secured; check in when the class opens for check-in.",
                checkedIn: false,
                dropIn,
                slotId: slot._id,
                member: dropInPersonPayload(member),
                guestCreated,
                linkedExisting: Boolean(person.linkedExisting),
            });
        }

        // Claim the seat atomically before charging, the same way class check-in does.
        // The read-then-save check above let parallel drop-ins overfill a class.
        const attendeeRow = {
            _id: new mongoose.Types.ObjectId(),
            memberId: member?._id || null,
            memberName: member?.name || "",
            method: "drop_in",
            dropInId: null,
            checkedInAt: new Date(),
        };
        const seatFilter = {
            _id: slot._id,
            status: "scheduled",
            $expr: {
                $lt: [
                    { $subtract: [
                        { $add: [{ $size: { $ifNull: ["$attendees", []] } }, { $ifNull: ["$bookedCount", 0] }] },
                        ownBooking ? 1 : 0,
                    ] },
                    "$capacity",
                ],
            },
        };
        if (member) seatFilter["attendees.memberId"] = { $ne: member._id };
        const claim = await SessionSlot.updateOne(seatFilter, { $push: { attendees: attendeeRow } });
        if (!claim.modifiedCount) {
            const fresh = await SessionSlot.findById(slot._id).select("status attendees.memberId").lean();
            if (fresh?.status !== "scheduled") {
                return res.status(404).json({ message: "Slot not found" });
            }
            if (member && (fresh?.attendees || []).some((a) => String(a.memberId) === String(member._id))) {
                return res.status(409).json({ message: "This member is already on the slot" });
            }
            return res.status(409).json({ code: "SLOT_FULL", message: "This slot has no remaining spots" });
        }
        const releaseSeat = () => SessionSlot.updateOne(
            { _id: slot._id },
            { $pull: { attendees: { _id: attendeeRow._id } } }
        ).catch(() => {});

        let guestCreated = false;
        let dropIn;
        try {
        // Decide the seller before a new guest gets the default sales manager as rep.
        const soldBy = await resolveDropInSeller(req.user, member);
        if (!member && person.pendingGuest) {
            member = await createDropInGuest(req, person.pendingGuest, slot.locationId);
            guestCreated = true;
        }

        dropIn = await DropIn.create({
            kind: "session",
            locationId: slot.locationId,
            memberId: member?._id || null,
            memberName: member?.name || "",
            guestName: "",
            sessionId: slot.sessionId,
            slotId: slot._id,
            amount,
            listPrice: priced.price,
            paymentMethod: paymentMethodOrDefault(req.body.paymentMethod),
            note: String(req.body.note || "").trim().slice(0, 300),
            createdBy: req.user.id,
            soldBy,
        });

        await SessionSlot.updateOne(
            { _id: slot._id, "attendees._id": attendeeRow._id },
            { $set: {
                "attendees.$.dropInId": dropIn._id,
                "attendees.$.memberId": member?._id || null,
                "attendees.$.memberName": member?.name || "",
            } }
        );
        } catch (err) {
            await releaseSeat();
            throw err;
        }

        if (member && ownBooking) {
            const booking = await markBookingAttended({ slotId: slot._id, memberId: member._id });
            if (booking?.orderId) {
                await fulfilDropInOrder({ orderId: booking.orderId, dropInId: dropIn._id, userId: req.user.id });
            }
        }

        if (member) {
            const sessionName = priced.session?.name || "session";
            member.userlog.push({
                type: "check-in",
                text: `Session drop-in · ${sessionName} · ${amount}`,
                createdBy: req.user.id,
                locationId: slot.locationId,
                sessionId: slot.sessionId,
                sessionName,
            });
            await member.save();
        }

        publishLive(req.user.tenantId, {
            type: "drop-in",
            message: `${member?.name || "Guest"} session drop-in`,
            dropInId: dropIn._id,
            slotId: slot._id,
        });

        res.status(201).json({
            message: "Session drop-in recorded",
            checkedIn: true,
            dropIn,
            slotId: slot._id,
            member: dropInPersonPayload(member),
            guestCreated,
            linkedExisting: Boolean(person.linkedExisting),
        });
    } catch (error) {
        if (error instanceof BookingError) {
            return res.status(error.statusCode).json({ code: error.code, message: error.message });
        }
        res.status(500).json({ message: error.message });
    }
};

const listDropIns = async (req, res) => {
    try {
        const blocked = await assertAnyDropIns(req);
        if (blocked) return res.status(blocked.status).json(blocked);

        const filter = { ...req.locationFilter };
        if (req.query.kind === "open_gym" || req.query.kind === "session") {
            filter.kind = req.query.kind;
        }
        if (req.query.locationId) filter.locationId = req.query.locationId;
        if (req.query.memberId && mongoose.Types.ObjectId.isValid(String(req.query.memberId))) {
            filter.memberId = req.query.memberId;
        }

        const dropIns = await DropIn.find(filter)
            .populate("locationId", "name locationId")
            .populate("sessionId", "name")
            .populate("createdBy", "name")
            .populate("soldBy", "name role")
            .sort({ createdAt: -1 })
            .limit(Math.min(200, Number(req.query.limit) || 50));

        res.json({ count: dropIns.length, dropIns });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

module.exports = {
    getDropInPricing,
    updateDropInDefaults,
    updateBranchOpenGymPrice,
    recordOpenGymDropIn,
    recordSessionDropIn,
    listDropIns,
};
