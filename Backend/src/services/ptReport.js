const Member = require("../models/Member");
const User = require("../models/User");
const { PT_MEMBER_FIELDS, HAS_PT_FILTER } = require("../utils/coachingAccess");
const { ptSessionsLeft } = require("../utils/checkInOptions");
const { ptClientSummary } = require("../utils/ptClientSummary");
const { userVisibleInLocationScope } = require("../utils/locationScope");
const { redactMemberForViewer } = require("../utils/memberPrivacy");
const { cairoDayBounds } = require("../utils/revenueUtils");
const { findStaffInTenant, withMembershipContext } = require("../utils/staffMembership");
const { ptLogCoachId, sessionsOf } = require("./payroll/ptSessionValue");
const { roundMoney } = require("../utils/retailMath");

const COACH_ROLES = ["Coach", "Head Coach"];
/** Row id for PT work and clients with no coach on record. */
const NO_COACH = "none";

/**
 * The PT report from loaded members. Pure.
 *   Sessions belong to the coach stamped on the check-in. PT packages carry no coach, so a sale counts for the
 *   member's current coach. Sold packages are dated and netted like the other revenue reports: by createdAt, minus refunds.
 * `coaches` (id, name) are always listed, even with no activity. `names` adds names for people no longer on the team.
 * With `onlyListed`, work of anyone outside `coaches` is left out (a branch is selected).
 */
function buildPtReport({ members, coaches, names = new Map(), start, end, coachId = null, onlyListed = false, viewer, now = new Date() }) {
    const rows = new Map();
    const addRow = (id, name) => {
        rows.set(id, { id, name: name || null, sessions: 0, packages: 0, revenue: 0, activeClients: 0, sessionsLeft: 0, low: 0, ending: 0 });
        return rows.get(id);
    };
    const rowFor = (id) => {
        const key = id || NO_COACH;
        return rows.get(key) || (onlyListed ? null : addRow(key, names.get(key)));
    };
    for (const coach of coaches) addRow(String(coach.id), coach.name);

    const inRange = (date) => date && new Date(date) >= start && new Date(date) <= end;
    const clients = [];
    const sessions = [];
    const packages = [];
    for (const raw of members) {
        const current = raw.current_couch ? String(raw.current_couch) : null;
        const { _id, name, systemId, memberId, phones } = redactMemberForViewer(raw, viewer);
        const who = { _id, name, systemId, memberId, phones };

        for (const log of raw.userlog || []) {
            if (log.type !== "pt-session" || !inRange(log.createdAt)) continue;
            const row = rowFor(ptLogCoachId(log, raw));
            if (!row) continue;
            row.sessions += sessionsOf(log);
            if (row.id === coachId) sessions.push({ ...who, at: log.createdAt, count: sessionsOf(log) });
        }

        for (const pack of raw.pt_subscriptions || []) {
            const amount = Math.max(0, (Number(pack.pricePaid) || 0) - (Number(pack.refundAmount) || 0));
            if (!amount || !inRange(pack.createdAt)) continue;
            const row = rowFor(current);
            if (!row) continue;
            row.packages += 1;
            row.revenue = roundMoney(row.revenue + amount);
            if (row.id === coachId) packages.push({ ...who, at: pack.createdAt, sessions: pack.sessions, amount, endDate: pack.endDate });
        }

        const pt = ptClientSummary(raw, now);
        const row = pt && rowFor(current);
        if (!row) continue;
        clients.push({
            ...who, pt, coachId: row.id, coachName: row.name,
            PT_sessions: raw.PT_sessions || 0, used_PT_sessions: raw.used_PT_sessions || 0,
        });
        if (pt.status !== "active") continue;
        row.activeClients += 1;
        row.sessionsLeft += ptSessionsLeft(raw);
        if (pt.low) row.low += 1;
        if (pt.ending) row.ending += 1;
    }

    const list = [...rows.values()].sort((a, b) => b.sessions - a.sessions || b.revenue - a.revenue || String(a.name).localeCompare(String(b.name)));
    const total = (key) => roundMoney(list.reduce((sum, row) => sum + row[key], 0));
    const newest = (a, b) => new Date(b.at) - new Date(a.at);
    return {
        totals: Object.fromEntries(["sessions", "packages", "revenue", "activeClients", "sessionsLeft", "low", "ending"].map((key) => [key, total(key)])),
        coaches: list,
        clients,
        sessions: sessions.sort(newest),
        packages: packages.sort(newest),
    };
}

/** `coachId` adds that coach's sessions and sold packages of the period. */
async function getPtReport({ user, tenant, locationScope }, { from, to, coachId }) {
    const { start, end } = cairoDayBounds(from, to);
    const [staff, members] = await Promise.all([
        findStaffInTenant(user.tenantId, {}, { select: "name role allowedLocationIds canAccessAllLocations tenantId memberships", lean: true }),
        Member.find({
            $or: [
                ...HAS_PT_FILTER.$or,
                { PT_sessions: { $gt: 0 } },
                { userlog: { $elemMatch: { type: "pt-session", createdAt: { $gte: start, $lte: end } } } },
            ],
        })
            .select(`name systemId memberId phones assignedSales PT_sessions used_PT_sessions PT_sessions_expDate userlog.type userlog.createdAt userlog.coachId userlog.sessionCount ${PT_MEMBER_FIELDS}`)
            .lean(),
    ]);
    const team = staff
        .map((person) => withMembershipContext(person, user.tenantId))
        .filter((person) => person && COACH_ROLES.includes(person.role));
    const visible = team.filter((person) => userVisibleInLocationScope(person, tenant, locationScope));
    // Members and PT packages have no branch: a branch shows the coaches who work there.
    const onlyListed = Boolean(locationScope) && locationScope.mode !== "unrestricted";

    const names = new Map(staff.map((person) => [String(person._id), person.name]));
    const missing = new Set();
    for (const member of members) {
        for (const id of [member.current_couch, ...(member.userlog || []).map((log) => log.coachId)]) {
            if (id && !names.has(String(id))) missing.add(String(id));
        }
    }
    if (missing.size) {
        for (const person of await User.find({ _id: { $in: [...missing] } }).select("name").lean()) names.set(String(person._id), person.name);
    }

    return {
        from, to,
        ...buildPtReport({
            members, names, start, end, coachId, onlyListed, viewer: user,
            coaches: visible.map((person) => ({ id: String(person._id), name: person.name })),
        }),
    };
}

module.exports = { buildPtReport, getPtReport, NO_COACH };
