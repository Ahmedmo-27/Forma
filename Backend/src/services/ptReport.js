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
const { loadResponses, loadTarget, loadWaiting, summarizeResponses } = require("./coaching/responseTime");
const { activePtSubscription } = require("../utils/coachingAccess");
const MemberRequest = require("../models/MemberRequest");
const { computeAdherence, gymTimeZone, loadCoachingData } = require("./coaching/adherence");
const { localDateKey } = require("./bi/time");

const COACH_ROLES = ["Coach", "Head Coach"];
/** Row id for PT work and clients with no coach on record. */
const NO_COACH = "none";
const DAY_MS = 24 * 60 * 60 * 1000;
/** A later PT package bought up to this long after the old one ended still counts as a renewal. */
const RENEW_GRACE_DAYS = 30;
const COUNTS = ["sessions", "packages", "revenue", "activeClients", "sessionsLeft", "low", "ending", "renewDue", "renewed", "interested", "interestConverted", "introMembers", "introConverted"];

const paidOf = (pack) => Math.max(0, (Number(pack.pricePaid) || 0) - (Number(pack.refundAmount) || 0));
const fullyRefunded = (pack) => Number(pack.refundAmount) > 0 && paidOf(pack) === 0;
const at = (date) => new Date(date).getTime();

/**
 * The PT report from loaded members. Pure.
 *   Sessions belong to the coach stamped on the check-in. PT packages carry no coach, so a sale counts for the
 *   member's current coach. Sold packages are dated and netted like the other revenue reports: by createdAt, minus refunds.
 * `coaches` (id, name) are always listed, even with no activity. `names` adds names for people no longer on the team.
 * With `onlyListed`, work of anyone outside `coaches` is left out (a branch is selected).
 */
function buildPtReport({ members, coaches, names = new Map(), start, end, coachId = null, onlyListed = false, viewer, now = new Date(), interests = [] }) {
    const rows = new Map();
    const addRow = (id, name) => {
        rows.set(id, { id, name: name || null, ...Object.fromEntries(COUNTS.map((key) => [key, 0])) });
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
    const interestsOf = new Map();
    for (const request of interests) {
        const key = String(request.memberId);
        interestsOf.set(key, [...(interestsOf.get(key) || []), request]);
    }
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

        // Conversion. A "sale" is any paid PT package; the dates decide what it answers.
        const paid = (raw.pt_subscriptions || []).filter((pack) => paidOf(pack) > 0);
        const boughtAfter = (date, other = null) => paid.some((pack) => pack !== other && at(pack.createdAt) >= at(date));
        const renewalWindowEnd = Math.min(at(end), now.getTime());
        for (const pack of raw.pt_subscriptions || []) {
            // Renewal rate: packages that ended in the period (up to today), and whether a later one was bought in time.
            if (!pack.endDate || at(pack.endDate) < at(start) || at(pack.endDate) > renewalWindowEnd || fullyRefunded(pack)) continue;
            const row = rowFor(current);
            if (!row) continue;
            row.renewDue += 1;
            const renewed = paid.some((other) => other !== pack
                && at(other.startDate) > at(pack.startDate)
                && at(other.createdAt) >= at(pack.createdAt)
                && at(other.createdAt) <= at(pack.endDate) + RENEW_GRACE_DAYS * DAY_MS);
            if (renewed) row.renewed += 1;
        }
        // "I'm interested in PT" in the period (not renew requests): did the member buy PT afterwards?
        const asked = interestsOf.get(String(raw._id));
        if (asked) {
            const row = rowFor(current);
            if (row) {
                row.interested += 1;
                if (boughtAfter(asked[0].createdAt)) row.interestConverted += 1;
            }
        }
        // Intro sessions: a membership with free PT sessions that started in the period, and a paid PT package after it.
        const intro = (raw.subscriptions || []).find((sub) => Number(sub.packageSnapshot?.free_pt_sessions) > 0
            && !sub.refunded && !sub.cancelled && inRange(sub.startDate));
        if (intro) {
            // Credit the coach who ran the first PT session after it; an intro member often has no coach yet.
            const first = (raw.userlog || [])
                .filter((log) => log.type === "pt-session" && at(log.createdAt) >= at(intro.startDate))
                .sort((a, b) => at(a.createdAt) - at(b.createdAt))[0];
            const row = rowFor(first ? ptLogCoachId(first, raw) : current);
            if (row) {
                row.introMembers += 1;
                if (boughtAfter(intro.startDate)) row.introConverted += 1;
            }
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
        totals: Object.fromEntries(COUNTS.map((key) => [key, total(key)])),
        coaches: list,
        clients,
        sessions: sessions.sort(newest),
        packages: packages.sort(newest),
    };
}

/** `coachId` adds that coach's sessions and sold packages of the period. */
async function getPtReport({ user, tenant, locationScope }, { from, to, coachId }) {
    const { start, end } = cairoDayBounds(from, to);
    const interests = await MemberRequest.find({ type: "pt_interest", renew: { $ne: true }, createdAt: { $gte: start, $lte: end } })
        .select("memberId createdAt").sort({ createdAt: 1 }).lean();
    const [staff, members, responses, responseTargetHours] = await Promise.all([
        findStaffInTenant(user.tenantId, {}, { select: "name role allowedLocationIds canAccessAllLocations tenantId memberships", lean: true }),
        Member.find({
            $or: [
                ...HAS_PT_FILTER.$or,
                { PT_sessions: { $gt: 0 } },
                { userlog: { $elemMatch: { type: "pt-session", createdAt: { $gte: start, $lte: end } } } },
                ...(interests.length ? [{ _id: { $in: interests.map((r) => r.memberId) } }] : []),
            ],
        })
            .select(`name systemId memberId phones assignedSales PT_sessions used_PT_sessions PT_sessions_expDate userlog.type userlog.createdAt userlog.coachId userlog.sessionCount ${PT_MEMBER_FIELDS}`)
            .lean(),
        loadResponses(start, end),
        loadTarget(user.tenantId),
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

    const report = buildPtReport({
        members, names, start, end, coachId, onlyListed, viewer: user, interests,
        coaches: visible.map((person) => ({ id: String(person._id), name: person.name })),
    });
    const replies = summarizeResponses(responses, responseTargetHours);
    const clients = members.filter((m) => m.current_couch && activePtSubscription(m)).map((m) => ({ id: m._id, coachId: m.current_couch }));
    const [waiting, planPct] = await Promise.all([
        loadWaiting(clients, responseTargetHours),
        planFollowThrough(members.filter((m) => m.current_couch && activePtSubscription(m)), { tenantId: user.tenantId, start, end }),
    ]);
    for (const row of report.coaches) {
        Object.assign(row, replies.get(row.id) || { replies: 0, avgReplyHours: null, onTargetPct: null }, {
            waitingPastTarget: responseTargetHours ? waiting.get(row.id) || 0 : null,
            planPct: planPct.get(row.id) ?? null,
        });
    }
    return { from, to, responseTargetHours, ...report };
}

/**
 * Per coach: the average plan follow-through (workouts and meals, as on the Adherence page) of their active PT
 * clients over the period up to today. Clients with no plan in force don't count.
 */
async function planFollowThrough(members, { tenantId, start, end, now = new Date() }) {
    const out = new Map();
    if (!members.length || start > now) return out;
    const timeZone = await gymTimeZone(tenantId);
    const from = localDateKey(start, timeZone);
    const to = localDateKey(end < now ? end : now, timeZone);
    const data = await loadCoachingData(members, from, to);
    const sums = new Map();
    for (const member of members) {
        const pct = computeAdherence({ ...data.get(String(member._id)), from, to, today: to, timeZone }).overallPct;
        if (pct == null) continue;
        const key = String(member.current_couch);
        const sum = sums.get(key) || { total: 0, count: 0 };
        sums.set(key, { total: sum.total + pct, count: sum.count + 1 });
    }
    for (const [key, { total, count }] of sums) out.set(key, Math.round(total / count));
    return out;
}

module.exports = { buildPtReport, getPtReport, planFollowThrough, NO_COACH, RENEW_GRACE_DAYS };
