const ptBooking = require("../services/coaching/ptBooking");
const Tenant = require("../models/Tenant");
const { writeAudit } = require("../utils/audit");
const logger = require("../utils/logger");

/** PT 1:1 times and bookings, staff side (services/coaching/ptBooking decides who may do what). */
const handle = (fn) => async (req, res) => {
    try {
        res.json(await fn(req));
    } catch (error) {
        if (error instanceof ptBooking.PtBookingError) return res.status(error.status).json({ code: error.code, message: error.message });
        logger.error("coaching", "PT booking request failed", { error: error.message });
        return res.status(500).json({ message: "Server error" });
    }
};

const audit = (req, action, targetType, targetId, meta = {}) =>
    writeAudit({ action, actor: req.user.id, actorRole: req.user.role, targetType, targetId, meta, req });


const cutoffHours = async (req) => {
    const tenant = await Tenant.findById(req.user.tenantId).select("settings.memberApp.booking").lean().exec();
    return tenant?.settings?.memberApp?.booking?.ptCancelCutoffHours ?? 12;
};

const listSlots = handle(async (req) => ({
    ...(await ptBooking.listSlots(req.user, { coachId: req.query.coachId, from: req.query.from, days: req.query.days })),
    cancelCutoffHours: await cutoffHours(req),
}));

const createSlots = handle(async (req) => {
    const out = await ptBooking.createSlots(req.user, req.body);
    await audit(req, "pt_slots_created", "user", req.body.coachId || req.user.id, { date: req.body.date, start: req.body.start, created: out.created });
    return out;
});

const updateSlot = handle(async (req) => {
    const out = await ptBooking.updateSlot(req.user, req.params.id, req.body);
    if (req.body.status === "closed") await audit(req, "pt_slot_closed", "user", out.slot.coachId, { slotId: out.slot.id, cancelled: out.cancelled });
    return out;
});

const addMember = handle((req) => ptBooking.addMember(req.user, req.params.id, req.body.memberId));

const resolveBooking = handle(async (req) => {
    const out = await ptBooking.staffResolveBooking(req.user, req.params.id, req.body, await cutoffHours(req));
    if (out.status === "used") await audit(req, "pt_booking_marked_used", "member", null, { bookingId: req.params.id });
    return out;
});

module.exports = { listSlots, createSlots, updateSlot, addMember, resolveBooking };
