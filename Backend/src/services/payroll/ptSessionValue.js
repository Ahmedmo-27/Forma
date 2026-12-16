const { toCents, fromCents } = require("../../utils/retailMath");

/**
 * What each delivered PT session is worth: package price / package sessions.
 * Sessions are drawn from the member's oldest package first, skipping expired and
 * refunded ones. Free sessions inside a membership package are worth 0.
 */

const time = (value) => (value ? new Date(value).getTime() : 0);
const sessionsOf = (log) => (Number(log.sessionCount) > 0 ? Number(log.sessionCount) : 1);

function ptPacks(member) {
    const packs = [];
    const add = (id, source, sessions, priceCents) => {
        if (!(sessions > 0)) return;
        packs.push({
            id,
            priceCents,
            sessions,
            used: 0,
            // Sold today for a later start still opens the sessions today.
            grantedAt: Math.min(time(source.startDate) || Infinity, time(source.createdAt) || Infinity),
            expiresAt: time(source.endDate) || Infinity,
            closedAt: time(source.refundedAt) || time(source.cancelledAt) || Infinity,
        });
    };
    for (const pack of member.pt_subscriptions || []) {
        add(pack._id, pack, Number(pack.sessions) || 0, toCents(pack.pricePaid));
    }
    for (const sub of member.subscriptions || []) {
        add(null, sub, Number(sub.packageSnapshot?.free_pt_sessions) || 0, 0);
    }
    return packs.sort((a, b) => a.grantedAt - b.grantedAt);
}

/** Use up to `count` sessions of one pack; the pack's shares always add up to its exact price. */
function draw(pack, count) {
    const taken = Math.min(count, pack.sessions - pack.used);
    const upTo = (n) => Math.round((pack.priceCents * n) / pack.sessions);
    const cents = upTo(pack.used + taken) - upTo(pack.used);
    pack.used += taken;
    return { taken, cents };
}

/**
 * Value of every pt-session log of one member.
 * @returns {Map<object, {value:number, ptSubscriptionId:*, unpriced:number}>} keyed by the log object.
 *   `unpriced` counts sessions with no paid package behind them.
 */
function ptSessionValues(member, now = new Date()) {
    const packs = ptPacks(member);
    const logs = (member.userlog || [])
        .filter((log) => log.type === "pt-session")
        .map((log) => ({ log, at: time(log.createdAt) || now.getTime() }))
        .sort((a, b) => a.at - b.at);

    // Sessions used before check-ins were logged came out of the oldest packages.
    let unlogged = (Number(member.used_PT_sessions) || 0) - logs.reduce((sum, { log }) => sum + sessionsOf(log), 0);
    for (const pack of packs) {
        if (unlogged <= 0) break;
        unlogged -= draw(pack, unlogged).taken;
    }

    const values = new Map();
    for (const { log, at } of logs) {
        let left = sessionsOf(log);
        let cents = 0;
        let unpriced = 0;
        let packId = null;
        const open = packs.filter((pack) => pack.grantedAt <= at && pack.closedAt > at);
        const ordered = [...open.filter((p) => p.expiresAt >= at), ...open.filter((p) => p.expiresAt < at)];
        for (const pack of ordered) {
            if (!left) break;
            const part = draw(pack, left);
            if (!part.taken) continue;
            left -= part.taken;
            cents += part.cents;
            if (!pack.priceCents) unpriced += part.taken;
            packId = packId || pack.id;
        }
        const stamped = log.sessionValue !== undefined && log.sessionValue !== null;
        values.set(log, {
            value: stamped ? log.sessionValue : fromCents(cents),
            ptSubscriptionId: log.ptSubscriptionId || packId,
            unpriced: unpriced + left,
        });
    }
    return values;
}

/** Fields to freeze on a pt-session log that was just added to `member.userlog`. */
function ptSessionStamp(member, log) {
    const { value, ptSubscriptionId } = ptSessionValues(member).get(log);
    return { sessionValue: value, ...(ptSubscriptionId ? { ptSubscriptionId } : {}) };
}

/** Coach credited for a log: stamped on the log, or the current coach on logs older than the stamp. */
function ptLogCoachId(log, member) {
    const coach = log.coachId !== undefined ? log.coachId : member.current_couch;
    return coach ? String(coach._id || coach) : null;
}

module.exports = { ptSessionValues, ptSessionStamp, ptLogCoachId, sessionsOf };
