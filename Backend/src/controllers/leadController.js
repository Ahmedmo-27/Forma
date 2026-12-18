const { Types } = require("mongoose");
const Lead = require("../models/Lead");
const Member = require("../models/Member");
const { httpError, fail, assertId } = require("../services/retailService");
const { addLocalDays } = require("../services/bi/time");
const { GUEST_TYPES, gymToday, defaultNextStep, wonAt, syncLeads } = require("../services/leadService");
const { redactMemberForViewer } = require("../utils/memberPrivacy");
const { memberPackageLocationFilter } = require("../utils/packageLocationEligibility");
const { buildMemberListFilter } = require("../utils/memberFilters");

const { LEAD_TYPES, LEAD_STAGES, OPEN_STAGES } = Lead;
/** Everyone else works only their own leads. */
const MANAGER_ROLES = ["Owner", "General Manager", "Sales Manager"];
const MEMBER_FIELDS = "name systemId phones photo status source assignedSales";
const CLOSED_DAYS_SHOWN = 30;
const MAX_CARDS = 300;
const UPCOMING_DAYS = 7;
const FOLLOW_UP_CARDS = 6;

const handle = (fn) => async (req, res) => {
    try {
        await fn(req, res);
    } catch (error) {
        // The unique index allows one open lead of each type per person.
        if (error?.code === 11000) return res.status(409).json({ code: "LEAD_ALREADY_OPEN", message: "This person already has an open lead of this type" });
        return fail(res, error);
    }
};

const isManager = (req) => MANAGER_ROLES.includes(req.user.role);
const isOpen = (stage) => OPEN_STAGES.includes(stage);

function populated(query) {
    return query.populate("member", MEMBER_FIELDS).populate("owner", "name role");
}

/** Phones are hidden here by the same rules as on the member pages. */
function present(lead, req) {
    const row = typeof lead.toObject === "function" ? lead.toObject() : lead;
    return { ...row, member: redactMemberForViewer(row.member, req.user) };
}

/** Leads this person may see, at the branch picked in the navbar, narrowed by the search box. */
async function visibleFilter(req) {
    const filter = {};
    if (!isManager(req)) filter.owner = new Types.ObjectId(String(req.user.id));
    else if (req.query.owner) {
        assertId(req.query.owner, "sales rep");
        filter.owner = new Types.ObjectId(String(req.query.owner));
    }
    if (LEAD_TYPES.includes(req.query.type)) filter.type = req.query.type;

    const search = typeof req.query.search === "string" ? req.query.search.trim().slice(0, 100) : "";
    const people = [memberPackageLocationFilter(req.locationScope), search ? buildMemberListFilter({ search }) : {}]
        .filter((part) => Object.keys(part).length);
    if (people.length) {
        const ids = await Lead.distinct("member", filter);
        filter.member = { $in: await Member.distinct("_id", { _id: { $in: ids }, $and: people }) };
    }
    return filter;
}

async function findCards(req, where, sort, limit) {
    const leads = await populated(Lead.find(where).select("-activities").sort(sort).limit(limit)).lean();
    return leads.filter((l) => l.member).map((l) => present(l, req));
}

async function readBoard(req, today) {
    const filter = await visibleFilter(req);
    const limit = Math.min(MAX_CARDS, Math.max(1, parseInt(req.query.limit, 10) || 30));
    const closedSince = { closedAt: { $gte: new Date(Date.now() - CLOSED_DAYS_SHOWN * 86400000) } };

    const cards = (where, sort) => findCards(req, { ...filter, ...where }, sort, limit);
    // Counted in one query: a query per column needs more database connections than the server keeps open.
    const [counts, due, ...columns] = await Promise.all([
        Lead.aggregate([
            { $match: { ...filter, $or: [{ stage: { $in: OPEN_STAGES } }, closedSince] } },
            { $group: {
                _id: "$stage",
                total: { $sum: 1 },
                due: { $sum: { $cond: [{ $lte: ["$nextStepOn", today] }, 1, 0] } },
                overdue: { $sum: { $cond: [{ $lt: ["$nextStepOn", today] }, 1, 0] } },
            } },
        ]),
        cards({ stage: { $in: OPEN_STAGES }, nextStepOn: { $lte: today } }, { nextStepOn: 1, _id: 1 }),
        ...LEAD_STAGES.map((stage) => (isOpen(stage)
            ? cards({ stage }, { nextStepOn: 1, _id: -1 })
            : cards({ stage, ...closedSince }, { closedAt: -1 }))),
    ]);
    const open = counts.filter((c) => isOpen(c._id));
    const sum = (field) => open.reduce((n, c) => n + c[field], 0);
    return {
        today,
        columns: LEAD_STAGES.map((stage, i) => ({ stage, total: counts.find((c) => c._id === stage)?.total || 0, leads: columns[i] })),
        due: { total: sum("due"), overdue: sum("overdue"), leads: due },
    };
}

/** Dashboard: the leads to contact now, then those due in the next week. */
async function readFollowUps(req, today) {
    const open = { ...await visibleFilter(req), stage: { $in: OPEN_STAGES } };
    const due = { ...open, nextStepOn: { $lte: today } };
    const lastDay = addLocalDays(today, UPCOMING_DAYS);
    const upcoming = { ...open, nextStepOn: { $gt: today, $lte: lastDay } };
    const soonest = { nextStepOn: 1, _id: 1 };
    const [[counts = { total: 0, due: 0, overdue: 0 }], dueLeads, upcomingLeads] = await Promise.all([
        Lead.aggregate([
            { $match: { ...open, nextStepOn: { $lte: lastDay } } },
            { $group: {
                _id: null,
                total: { $sum: 1 },
                due: { $sum: { $cond: [{ $lte: ["$nextStepOn", today] }, 1, 0] } },
                overdue: { $sum: { $cond: [{ $lt: ["$nextStepOn", today] }, 1, 0] } },
            } },
        ]),
        findCards(req, due, soonest, FOLLOW_UP_CARDS),
        findCards(req, upcoming, soonest, FOLLOW_UP_CARDS),
    ]);
    return {
        today,
        due: { total: counts.due, overdue: counts.overdue, leads: dueLeads },
        upcoming: { total: counts.total - counts.due, leads: upcomingLeads },
    };
}

/** The sync rarely changes anything, so read alongside it and read again only when it did. */
const sendSynced = (read) => handle(async (req, res) => {
    const today = gymToday(req.tenant);
    const [changes, data] = await Promise.all([syncLeads(today), read(req, today)]);
    res.json(changes ? await read(req, today) : data);
});
const getBoard = sendSynced(readBoard);
const getFollowUps = sendSynced(readFollowUps);

/** One lead this person may work, or 404. Ownership is read from the member, so a transfer counts at once. */
async function loadLead(req) {
    assertId(req.params.id, "lead");
    const lead = await populated(Lead.findById(req.params.id)).populate("activities.by", "name");
    const mine = lead?.member && (isManager(req) || String(lead.member.assignedSales) === String(req.user.id));
    if (!mine) throw httpError(404, "Lead not found");
    return lead;
}

async function saveAndSend(lead, req, res, status = 200) {
    await lead.save();
    await lead.populate("activities.by", "name");
    res.status(status).json({ lead: present(lead, req) });
}

function moveTo(lead, stage, req, { lostReason = null } = {}) {
    if (stage === lead.stage) return;
    lead.stage = stage;
    lead.lostReason = stage === "lost" ? lostReason : null;
    lead.closedAt = isOpen(stage) ? null : new Date();
    lead.activities.push({ kind: "stage", stage, by: req.user.id });
}

const getLead = handle(async (req, res) => {
    res.json({ lead: present(await loadLead(req), req) });
});

const createLead = handle(async (req, res) => {
    const { memberId, type, nextStepOn } = req.body;
    const member = await Member.findById(memberId).select("status assignedSales").lean();
    if (!member) throw httpError(404, "Member not found");
    if (!isManager(req) && String(member.assignedSales) !== String(req.user.id)) {
        throw httpError(403, "This member is not assigned to you. Request them first.");
    }
    const isGuest = member.status === "guest";
    if (GUEST_TYPES.includes(type) !== isGuest && type !== "pt_interest") {
        throw httpError(400, isGuest ? "Guests can only have a new guest, referral or PT lead" : "New guest and referral leads are for guests only");
    }
    const created = await Lead.create({
        member: member._id,
        type,
        owner: member.assignedSales || null,
        nextStepOn: nextStepOn || defaultNextStep(type, gymToday(req.tenant)),
        createdBy: req.user.id,
    });
    res.status(201).json({ lead: present(await populated(Lead.findById(created._id)).lean(), req) });
});

const updateLead = handle(async (req, res) => {
    const lead = await loadLead(req);
    const { stage, lostReason, nextStepOn } = req.body;
    if (stage && stage !== "won" && !isOpen(lead.stage)) {
        // The sync would mark it won again on the next board load.
        const sales = await Member.findById(lead.member._id).select("status subscriptions pt_subscriptions").lean();
        if (wonAt(lead, sales)) throw httpError(409, "This person bought after the lead opened, so it stays closed. Add a new lead instead.");
    }
    if (stage) moveTo(lead, stage, req, { lostReason });
    lead.nextStepOn = isOpen(lead.stage)
        ? nextStepOn || lead.nextStepOn || defaultNextStep(lead.type, gymToday(req.tenant))
        : null;
    await saveAndSend(lead, req, res);
});

/** Log a call or visit. It also moves a new lead to Contacted and pushes a due follow-up forward. */
const addActivity = handle(async (req, res) => {
    const lead = await loadLead(req);
    if (!isOpen(lead.stage)) throw httpError(409, "This lead is closed. Move it back to an open stage first.");
    const { outcome } = req.body;
    lead.activities.push({ ...req.body, by: req.user.id });
    if (lead.stage === "new" && outcome !== "no_answer") moveTo(lead, "contacted", req);
    const today = gymToday(req.tenant);
    // A later date was picked on purpose (a booked visit): keep it.
    if (lead.nextStepOn <= today) {
        const retry = outcome === "no_answer" || outcome === "call_back";
        lead.nextStepOn = defaultNextStep(retry ? "new_guest" : lead.type, today);
    }
    await saveAndSend(lead, req, res, 201);
});

module.exports = { getBoard, getFollowUps, getLead, createLead, updateLead, addActivity };
