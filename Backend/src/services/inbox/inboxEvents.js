/**
 * In-process SSE fan-out for inbox UI. Scoped by tenantId.
 * Suitable for a single Node process (Render web service); not multi-instance.
 */

const MAX_CLIENTS_PER_TENANT = 40;
const HEARTBEAT_MS = 25000;

/** @type {Map<string, Set<{ id: number, res: import('express').Response, userId: string }>>} */
const tenants = new Map();
let nextId = 1;

function tenantKey(tenantId) {
    return String(tenantId || "");
}

function clientsOf(tenantId) {
    const key = tenantKey(tenantId);
    if (!tenants.has(key)) tenants.set(key, new Set());
    return tenants.get(key);
}

function writeEvent(res, event, data) {
    if (res.writableEnded) return;
    res.write(`event: ${event}\n`);
    res.write(`data: ${JSON.stringify(data)}\n\n`);
}

/**
 * Register an authenticated SSE response for a tenant.
 * Returns an unsubscribe function.
 */
function subscribe({ tenantId, userId, res }) {
    const set = clientsOf(tenantId);
    while (set.size >= MAX_CLIENTS_PER_TENANT) {
        const oldest = set.values().next().value;
        if (!oldest) break;
        set.delete(oldest);
        try {
            oldest.res.end();
        } catch {
            /* ignore */
        }
    }

    const client = { id: nextId++, res, userId: String(userId || "") };
    set.add(client);

    writeEvent(res, "ready", { ok: true, ts: Date.now() });

    const heartbeat = setInterval(() => {
        try {
            if (res.writableEnded) {
                clearInterval(heartbeat);
                return;
            }
            res.write(`: ping ${Date.now()}\n\n`);
        } catch {
            clearInterval(heartbeat);
        }
    }, HEARTBEAT_MS);

    const cleanup = () => {
        clearInterval(heartbeat);
        set.delete(client);
        if (set.size === 0) tenants.delete(tenantKey(tenantId));
    };
    client.cleanup = cleanup;

    res.on("close", cleanup);
    res.on("error", cleanup);
    return cleanup;
}

/**
 * Publish an inbox event to SSE clients for the tenant, scoped to `options.userId` when provided.
 * @param {string} tenantId
 * @param {string} type - message | conversation | status | conversation.upsert
 * @param {object} payload
 * @param {{ userId?: string }} [options]
 */
function publish(tenantId, type, payload = {}, options = {}) {
    const hasUserOption = Boolean(options) && Object.prototype.hasOwnProperty.call(options, "userId");
    const targetUserId = hasUserOption ? String(options.userId || "") : null;
    if (hasUserOption && !targetUserId) return 0;

    const set = tenants.get(tenantKey(tenantId));
    if (!set || !set.size) return 0;
    const body = { type, ...payload, ts: Date.now() };
    let sent = 0;
    for (const client of [...set]) {
        if (targetUserId && client.userId !== targetUserId) continue;
        try {
            writeEvent(client.res, "inbox", body);
            sent += 1;
        } catch {
            if (typeof client.cleanup === "function") {
                client.cleanup();
            } else {
                set.delete(client);
            }
            try {
                client.res.end();
            } catch {
                /* ignore */
            }
        }
    }
    return sent;
}

/**
 * Close and remove all SSE client streams matching `(tenantId, userId)`.
 */
function disconnectUser(tenantId, userId) {
    const targetUserId = String(userId || "");
    if (!targetUserId) return 0;
    const key = tenantKey(tenantId);
    const set = tenants.get(key);
    if (!set || !set.size) return 0;
    let closed = 0;
    for (const client of [...set]) {
        if (client.userId !== targetUserId) continue;
        closed += 1;
        if (typeof client.cleanup === "function") {
            client.cleanup();
        } else {
            set.delete(client);
            if (set.size === 0) tenants.delete(key);
        }
        try {
            if (!client.res.writableEnded) client.res.end();
        } catch {
            /* ignore */
        }
    }
    return closed;
}

function subscriberCount(tenantId, userId) {
    const set = tenants.get(tenantKey(tenantId));
    if (!set) return 0;
    if (!userId) return set.size;
    const target = String(userId);
    let count = 0;
    for (const client of set) {
        if (client.userId === target) count += 1;
    }
    return count;
}

module.exports = {
    subscribe,
    publish,
    disconnectUser,
    subscriberCount,
};
