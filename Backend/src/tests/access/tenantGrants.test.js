/**
 * Tenant level: an Owner, General Manager or delegated manager gives a role or
 * one person access beyond their defaults. Whatever the app then shows them
 * (their access list) must also pass on the server, route by route.
 *
 * Covers, for every staff role:
 * - a per-user feature grant, with and without a saved role checklist
 * - a per-user extra area (accessOverrides.add)
 * - a role checklist that adds an area
 */
import { describe, expect, it } from "vitest";
import { STAFF_ROLES, describeGate, firstBlockingGate, loadRouteGates, nodeRequire } from "./gateInventory.js";

const { ACCESS_CATALOG } = nodeRequire("config/accessCatalog.js");
const { AREA_KEYS, featureArea } = nodeRequire("config/roleAccess.js");
const accessControl = nodeRequire("utils/accessControl.js");

function blankUser(role) {
    return { _id: "u1", id: "u1", role, featureAccess: { grants: [], revokes: [] }, accessOverrides: { add: [], remove: [] } };
}

function scenarios(role) {
    const list = [];
    const defaults = accessControl.roleDefaults(role);
    for (const feature of ACCESS_CATALOG) {
        if (feature.defaultRoles.includes(role)) continue;
        const user = blankUser(role);
        accessControl.setFeatureEnabled(user, feature.key, true);
        list.push({ label: `grant ${feature.key}`, user, roleAccess: null, focus: [feature.key] });
        const saved = blankUser(role);
        accessControl.setFeatureEnabled(saved, feature.key, true);
        list.push({ label: `grant ${feature.key} with saved checklist`, user: saved, roleAccess: { [role]: defaults }, focus: [feature.key] });
    }
    for (const area of AREA_KEYS) {
        const focus = ACCESS_CATALOG.filter((feature) => featureArea(feature.key) === area).map((feature) => feature.key);
        const user = blankUser(role);
        user.accessOverrides.add = [area];
        list.push({ label: `extra area ${area}`, user, roleAccess: null, focus });
        if (!defaults.includes(area)) {
            list.push({ label: `checklist adds ${area}`, user: blankUser(role), roleAccess: { [role]: [...defaults, area] }, focus });
        }
    }
    return list;
}

/** True when the app would show this route as available to the person. */
function appShowsRoute(route, role, access, areas) {
    const featureGates = route.gates.filter((gate) => gate.kind === "allowRoles" || gate.kind === "allowAny");
    if (!featureGates.length) return false;
    const featuresOk = featureGates.every((gate) => gate.keys.some((key) => access.has(key)));
    const areasOk = route.gates
        .filter((gate) => gate.kind === "requireAccess")
        .every((gate) => areas.includes(gate.area)
            || featureGates.some((fg) => fg.keys.some((key) => access.has(key) && featureArea(key) === gate.area)));
    const rolesOk = route.gates.filter((gate) => gate.kind === "authorize").every((gate) => gate.roles.includes(role));
    return featuresOk && areasOk && rolesOk;
}

describe("Tenant access grants reach the server", () => {
    const { routes, failures } = loadRouteGates();

    it("loads every staff router", () => {
        expect(failures).toEqual([]);
        expect(routes.length).toBeGreaterThan(200);
    });

    for (const role of STAFF_ROLES) {
        it(`${role}: every extra feature or area the app shows passes its routes`, async () => {
            const problems = [];
            let checked = 0;
            for (const scenario of scenarios(role)) {
                const context = { roleAccess: scenario.roleAccess, planFeatures: null };
                const access = accessControl.resolveEffectiveKeys(scenario.user, context);
                const areas = accessControl.effectiveAreas(scenario.user, context);
                const added = scenario.focus.filter((key) => access.has(key));
                if (!added.length) continue;
                for (const route of routes) {
                    const touches = route.gates.some((gate) => (gate.kind === "allowRoles" || gate.kind === "allowAny")
                        && gate.keys.some((key) => added.includes(key)));
                    if (!touches || !appShowsRoute(route, role, access, areas)) continue;
                    checked += 1;
                    const req = { user: scenario.user, tenant: { roleAccess: scenario.roleAccess }, planFeatures: null };
                    // Plan gates are covered by platformGrants.test.js.
                    const blocked = await firstBlockingGate(route, req, { kinds: ["allowRoles", "allowAny", "requireAccess", "authorize"] });
                    if (blocked) {
                        problems.push(`${scenario.label}: ${route.method} ${route.file} ${route.path} blocked by ${describeGate(blocked)}`);
                    }
                }
            }
            expect(checked).toBeGreaterThan(0);
            expect(problems, `${role} sees features the server refuses:\n${problems.slice(0, 25).join("\n")}`).toEqual([]);
        });
    }
});
