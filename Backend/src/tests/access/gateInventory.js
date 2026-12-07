/**
 * Loads every tenant staff router and records the access gates on each route,
 * so the grant audits can test exactly what production enforces.
 *
 * Gates are recorded by wrapping the real gate factories before the routers
 * load. The wrapped middleware still runs the original check.
 */
import fs from "fs";
import path from "path";
import { createRequire } from "module";
import { fileURLToPath } from "url";

const require = createRequire(import.meta.url);
const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

// Member-app, platform admin and public routers use other auth and are not staff access.
const SKIP = /platform|public|memberPortal|member_|appInbox/i;

let cached = null;

function tag(fn, meta) {
    fn.__gate = meta;
    return fn;
}

export function loadRouteGates() {
    if (cached) return cached;
    process.env.JWT_SECRET = process.env.JWT_SECRET || "x".repeat(40);

    const access = require(path.join(SRC, "middleware/accessMiddleware.js"));
    const auth = require(path.join(SRC, "middleware/authMiddleware.js"));
    const rolePath = require.resolve(path.join(SRC, "middleware/roleMiddleware.js"));
    const authorize = require(rolePath);

    const original = {
        allowRoles: access.allowRoles,
        allowAnyFeature: access.allowAnyFeature,
        requireAccess: access.requireAccess,
        authorizeRoles: auth.authorizeRoles,
    };
    access.allowRoles = (key, ...roles) => tag(original.allowRoles(key, ...roles), { kind: "allowRoles", keys: [key], roles });
    access.allowAnyFeature = (keys, ...roles) => tag(original.allowAnyFeature(keys, ...roles), { kind: "allowAny", keys, roles });
    access.requireAccess = (area) => tag(original.requireAccess(area), { kind: "requireAccess", area });
    auth.authorizeRoles = (...roles) => tag(original.authorizeRoles(...roles), { kind: "authorize", roles });
    require.cache[rolePath].exports = (...roles) => tag(authorize(...roles), { kind: "authorize", roles });

    const routes = [];
    const failures = [];
    const files = fs.readdirSync(path.join(SRC, "routes"))
        .filter((file) => file.endsWith(".js") && !file.endsWith(".test.js") && !SKIP.test(file));

    function gateOf(handle) {
        if (handle?.__gate) return { ...handle.__gate, fn: handle };
        // requireFeature tags its own middleware with the plan key.
        if (handle?.featureKey) return { kind: "plan", keys: [handle.featureKey], fn: handle };
        return null;
    }

    function walk(file, router, inherited) {
        const gates = [...inherited];
        for (const layer of router.stack || []) {
            if (layer.route) {
                const own = layer.route.stack.map((entry) => gateOf(entry.handle)).filter(Boolean);
                for (const method of Object.keys(layer.route.methods)) {
                    routes.push({ file, method: method.toUpperCase(), path: layer.route.path, gates: [...gates, ...own] });
                }
            } else if (gateOf(layer.handle)) {
                gates.push(gateOf(layer.handle));
            } else if (layer.handle?.stack) {
                walk(file, layer.handle, gates);
            }
        }
    }

    try {
        for (const file of files) {
            try {
                walk(file, require(path.join(SRC, "routes", file)), []);
            } catch (error) {
                failures.push(`${file}: ${error.message.split("\n")[0]}`);
            }
        }
    } finally {
        Object.assign(access, {
            allowRoles: original.allowRoles,
            allowAnyFeature: original.allowAnyFeature,
            requireAccess: original.requireAccess,
        });
        auth.authorizeRoles = original.authorizeRoles;
        require.cache[rolePath].exports = authorize;
    }

    cached = { routes, failures, files };
    return cached;
}

/** Runs a route's gates in order. Resolves to the first gate that refused, or null. */
export async function firstBlockingGate(route, req, { kinds } = {}) {
    for (const gate of route.gates) {
        if (kinds && !kinds.includes(gate.kind)) continue;
        let passed = false;
        const res = { status() { return this; }, json() { return this; } };
        await gate.fn(req, res, (error) => { passed = !error; });
        if (!passed) return gate;
    }
    return null;
}

export function describeGate(gate) {
    const detail = gate.keys ? gate.keys.join(",") : gate.area || (gate.roles || []).join(",");
    return `${gate.kind}(${detail})`;
}

export function nodeRequire(relative) {
    return require(path.join(SRC, relative));
}

export const STAFF_ROLES = ["General Manager", "Sales Manager", "Sales", "Head Coach", "Coach", "Receptionist", "Accountant", "Retail"];
