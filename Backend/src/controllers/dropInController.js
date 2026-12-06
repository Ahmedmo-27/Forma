const mongoose = require("mongoose");
const DropIn = require("../models/DropIn");
const ClassSession = require("../models/ClassSession");
const Member = require("../models/Member");
const Location = require("../models/Location");
const Tenant = require("../models/Tenant");
const {
    allowsOpenGymDropIns,
    allowsClassDropIns,
} = require("../utils/tenantTypeBehavior");
const {
    getTenantDropInDefaults,
    resolveOpenGymDropInPrice,
    resolveClassDropInPrice,
    asMoney,
} = require("../utils/dropInPricing");
const { publishLive } = require("../utils/liveEvents");
const { findMemberByIdentifier } = require("../utils/memberLookup");
const { cairoDayBounds } = require("../utils/revenueUtils");
const { resolveDropInSoldBy } = require("../utils/salesCredit");

async function loadTenantForDropIns(tenantId) {
    return Tenant.findById(tenantId)
        .select("settings.gymMode tenantTypeId")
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

async function assertClassDropIns(req) {
    const tenant = await loadTenantForDropIns(req.user.tenantId);
    if (!allowsClassDropIns(tenant)) {
        return {
            status: 403,
            code: "CLASS_DROPINS_DISABLED",
            message: "Class drop-ins are not available for this gym type",
        };
    }
    return null;
}

/** Pricing/list endpoints: allow if either open-gym or class drop-ins are enabled. */
async function assertAnyDropIns(req) {
    const tenant = await loadTenantForDropIns(req.user.tenantId);
    if (!allowsOpenGymDropIns(tenant) && !allowsClassDropIns(tenant)) {
        return {
            status: 403,
            code: "DROPINS_DISABLED",
            message: "Drop-ins are not available for this gym type",
        };
    }
    return null;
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
        const locations = await Location.find({})
            .select("name locationId openGymDropInPrice")
            .sort({ name: 1 })
            .lean();
        const Class = require("../models/Class");
        const classes = await Class.find({ isActive: true })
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
            classes: classes.map((cls) => ({
                classId: cls._id,
                name: cls.name,
                allowDropIn: cls.allowDropIn !== false,
                dropInPrice: cls.dropInPrice,
                resolvedPrice: cls.dropInPrice == null
                    ? defaults.defaultClassDropInPrice
                    : asMoney(cls.dropInPrice),
                source: cls.dropInPrice == null ? "default" : "class",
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

        if (req.body.defaultClassDropInPrice !== undefined) {
            tenant.settings.defaultClassDropInPrice = asMoney(req.body.defaultClassDropInPrice, 0);
        }
        if (req.body.defaultOpenGymDropInPrice !== undefined) {
            tenant.settings.defaultOpenGymDropInPrice = asMoney(req.body.defaultOpenGymDropInPrice, 0);
        }
        tenant.markModified("settings");
        await tenant.save();

        res.json({
            message: "Drop-in defaults updated",
            defaults: {
                defaultClassDropInPrice: tenant.settings.defaultClassDropInPrice,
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

        let member = null;
        if (req.body.memberId || req.body.identifier) {
            member = await resolveMember(req.body.memberId || req.body.identifier);
            if (!member) return res.status(404).json({ message: "Member not found" });
        }
        const guestName = String(req.body.guestName || "").trim();
        if (!member && !guestName) {
            return res.status(400).json({ message: "Provide a member or guest name" });
        }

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

        const dropIn = await DropIn.create({
            kind: "open_gym",
            locationId,
            memberId: member?._id || null,
            memberName: member?.name || "",
            guestName: member ? "" : guestName,
            amount,
            listPrice: priced.price,
            paymentMethod: paymentMethodOrDefault(req.body.paymentMethod),
            note: String(req.body.note || "").trim().slice(0, 300),
            createdBy: req.user.id,
            soldBy: resolveDropInSoldBy(req.user, member),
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
            message: `${member?.name || guestName} open gym drop-in`,
            dropInId: dropIn._id,
        });

        res.status(201).json({ message: "Open gym drop-in recorded", dropIn });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

const recordClassDropIn = async (req, res) => {
    try {
        const blocked = await assertClassDropIns(req);
        if (blocked) return res.status(blocked.status).json(blocked);

        const sessionId = req.body.sessionId;
        if (!sessionId) return res.status(400).json({ message: "sessionId is required" });

        const session = await ClassSession.findById(sessionId);
        if (!session || session.status !== "scheduled") {
            return res.status(404).json({ message: "Session not found" });
        }

        const priced = await resolveClassDropInPrice(req.user.tenantId, session.classId);
        if (priced.error) {
            return res.status(priced.code === "DROP_IN_DISABLED" ? 409 : 404).json({
                code: priced.code,
                message: priced.error,
            });
        }

        const amount = req.body.amount != null && req.body.amount !== ""
            ? asMoney(req.body.amount, priced.price)
            : priced.price;

        let member = null;
        if (req.body.memberId || req.body.identifier) {
            member = await resolveMember(req.body.memberId || req.body.identifier);
            if (!member) return res.status(404).json({ message: "Member not found" });
        }
        const guestName = String(req.body.guestName || "").trim();
        if (!member && !guestName) {
            return res.status(400).json({ message: "Provide a member or guest name" });
        }

        if (member) {
            const already = (session.attendees || []).some(
                (a) => String(a.memberId) === String(member._id)
            );
            if (already) {
                return res.status(409).json({ message: "This member is already on the session" });
            }
        }

        if ((session.attendees || []).length >= session.capacity) {
            return res.status(409).json({
                code: "SESSION_FULL",
                message: "This session has no remaining spots",
            });
        }

        const dropIn = await DropIn.create({
            kind: "class",
            locationId: session.locationId,
            memberId: member?._id || null,
            memberName: member?.name || "",
            guestName: member ? "" : guestName,
            classId: session.classId,
            sessionId: session._id,
            amount,
            listPrice: priced.price,
            paymentMethod: paymentMethodOrDefault(req.body.paymentMethod),
            note: String(req.body.note || "").trim().slice(0, 300),
            createdBy: req.user.id,
            soldBy: resolveDropInSoldBy(req.user, member),
        });

        session.attendees.push({
            memberId: member?._id || null,
            memberName: member?.name || guestName,
            method: "drop_in",
            dropInId: dropIn._id,
            checkedInAt: new Date(),
        });
        await session.save();

        if (member) {
            const className = priced.class?.name || "class";
            member.userlog.push({
                type: "check-in",
                text: `Class drop-in · ${className} · ${amount}`,
                createdBy: req.user.id,
                locationId: session.locationId,
                classId: session.classId,
                className,
            });
            await member.save();
        }

        publishLive(req.user.tenantId, {
            type: "drop-in",
            message: `${member?.name || guestName} class drop-in`,
            dropInId: dropIn._id,
            sessionId: session._id,
        });

        res.status(201).json({ message: "Class drop-in recorded", dropIn, sessionId: session._id });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

const listDropIns = async (req, res) => {
    try {
        const blocked = await assertAnyDropIns(req);
        if (blocked) return res.status(blocked.status).json(blocked);

        const filter = {};
        if (req.query.kind === "open_gym" || req.query.kind === "class") {
            filter.kind = req.query.kind;
        }
        if (req.query.locationId) filter.locationId = req.query.locationId;
        if (req.query.memberId && mongoose.Types.ObjectId.isValid(String(req.query.memberId))) {
            filter.memberId = req.query.memberId;
        }

        const dropIns = await DropIn.find(filter)
            .populate("locationId", "name locationId")
            .populate("classId", "name")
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
    recordClassDropIn,
    listDropIns,
};
