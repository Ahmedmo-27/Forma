/**
 * Platform level: super admin gives a gym a module, feature or role beyond its
 * plan or tenant type (featureOverrides.add, a feature trial, roleOverrides.add).
 * The gym must then really get it: every key the app checks must be one the
 * platform can switch on, and every route the gym's staff can see must pass,
 * including the plan gate.
 */
import { afterEach, describe, expect, it } from "vitest";
import { TENANT_GUARDS, REPORT_FEATURES } from "../../../../Frontend/src/lib/tenantGuards.js";
import { creatableRolesFor } from "../../../../Frontend/src/lib/roles.js";
import { STAFF_ROLES, describeGate, firstBlockingGate, loadRouteGates, nodeRequire } from "./gateInventory.js";

const { FEATURE_KEYS, RETIRED_FEATURES } = nodeRequire("config/featureRegistry.js");
const { ACCESS_CATALOG } = nodeRequire("config/accessCatalog.js");
const { AREAS, AREA_KEYS, featureArea } = nodeRequire("config/roleAccess.js");
const { getEffectiveFeatures, getEffectiveRoles } = nodeRequire("models/Tenant.js");
const { respondIfRoleNotInPlan } = nodeRequire("middleware/tenantStatus.js");
const rollout = nodeRequire("services/featureRollout.js");
const accessControl = nodeRequire("utils/accessControl.js");

const LIVE_KEYS = FEATURE_KEYS.filter((key) => !RETIRED_FEATURES.includes(key));
const LIVE = new Set(LIVE_KEYS);
const TENANT_ID = "64b000000000000000000001";
// Core pages every gym has; they are deliberately not tied to a plan key.
const ALWAYS_ON_PAGES = ["/owner/dashboard", "/owner/settings"];

function planGateKeys(routes) {
    return [...new Set(routes.flatMap((route) => route.gates.filter((gate) => gate.kind === "plan").flatMap((gate) => gate.keys)))].sort();
}

/** A gym whose plan has everything except `key`, which the platform adds for this gym only. */
function gymWithAddedKey(key, how = "override") {
    const plan = { features: LIVE_KEYS.filter((k) => k !== key), allowedRoles: [] };
    const tenant = { _id: TENANT_ID, featureOverrides: { add: [], remove: [] }, featureTrials: [] };
    if (how === "override") tenant.featureOverrides.add = [key];
    if (how === "trial") tenant.featureTrials = [{ featureKey: key, endsAt: new Date(Date.now() + 86400000) }];
    return { plan, tenant };
}

async function planGatePasses(key, plan, tenant) {
    const { requireFeature } = nodeRequire("middleware/featureGating.js");
    let passed = false;
    const req = { user: { tenantId: TENANT_ID, role: "Owner" }, tenant, plan };
    const res = { status() { return this; }, json() { return this; } };
    await requireFeature(key)(req, res, (error) => { passed = !error; });
    return passed;
}

describe("Platform grants to a gym", () => {
    const { routes, failures } = loadRouteGates();

    afterEach(() => rollout._setRulesForTest([]));

    it("loads every staff router", () => {
        expect(failures).toEqual([]);
    });

    it("only checks plan keys the platform can switch on", () => {
        const used = {
            "route requireFeature": planGateKeys(routes),
            "access catalog planFeature": ACCESS_CATALOG.map((feature) => feature.planFeature).filter(Boolean),
            "role area planFeature": AREAS.map((area) => area.planFeature).filter(Boolean),
            "frontend route guard": TENANT_GUARDS.flatMap((guard) => (Array.isArray(guard.feature) ? guard.feature : [guard.feature])).filter(Boolean),
            "frontend report features": REPORT_FEATURES,
        };
        const unknown = Object.entries(used).flatMap(([where, keys]) => keys.filter((key) => !LIVE.has(key)).map((key) => `${where}: ${key}`));
        expect(unknown, "These keys are checked but missing from featureRegistry, so no gym can ever be given them").toEqual([]);
    });

    it("gives every frontend page a plan key", () => {
        const missing = TENANT_GUARDS.filter((guard) => !guard.feature && !ALWAYS_ON_PAGES.includes(guard.path)).map((guard) => guard.path);
        expect(missing).toEqual([]);
    });

    for (const key of LIVE_KEYS) {
        it(`${key}: a per-gym add or trial turns it on, a per-gym remove turns it off`, async () => {
            const added = gymWithAddedKey(key, "override");
            expect(getEffectiveFeatures(added.tenant, added.plan)).toContain(key);
            expect(await planGatePasses(key, added.plan, added.tenant)).toBe(true);

            const trial = gymWithAddedKey(key, "trial");
            expect(getEffectiveFeatures(trial.tenant, trial.plan)).toContain(key);
            expect(await planGatePasses(key, trial.plan, trial.tenant)).toBe(true);

            const removed = { plan: { features: LIVE_KEYS }, tenant: { _id: TENANT_ID, featureOverrides: { add: [], remove: [key] } } };
            expect(getEffectiveFeatures(removed.tenant, removed.plan)).not.toContain(key);
            expect(await planGatePasses(key, removed.plan, removed.tenant)).toBe(false);

            // A staged rollout (pilot only, this gym not in the pilot) must not undo an explicit grant.
            rollout._setRulesForTest([{ key, rollout: { mode: "pilot", pilotTenantIds: [] } }]);
            expect(getEffectiveFeatures(added.tenant, added.plan), "override during staged rollout").toContain(key);
            expect(getEffectiveFeatures(trial.tenant, trial.plan), "trial during staged rollout").toContain(key);
        });
    }

    it("treats a module added for one gym exactly like a module in its plan, for every role and route", async () => {
        const problems = [];
        let checked = 0;
        for (const key of planGateKeys(routes)) {
            const inPlan = { plan: { features: LIVE_KEYS }, tenant: { _id: TENANT_ID, featureOverrides: { add: [], remove: [] } } };
            const added = gymWithAddedKey(key, "override");
            const trial = gymWithAddedKey(key, "trial");
            const removed = { plan: { features: LIVE_KEYS }, tenant: { _id: TENANT_ID, featureOverrides: { add: [], remove: [key] } } };
            const keyRoutes = routes.filter((route) => route.gates.some((gate) => gate.kind === "plan" && gate.keys.includes(key)));
            for (const role of ["Owner", ...STAFF_ROLES]) {
                for (const roleAccess of [null, { [role]: AREA_KEYS }]) {
                    const user = { _id: "u1", id: "u1", tenantId: TENANT_ID, role, featureAccess: { grants: [], revokes: [] }, accessOverrides: { add: [], remove: [] } };
                    const outcome = async (gym, route) => {
                        const planFeatures = getEffectiveFeatures(gym.tenant, gym.plan);
                        const req = { user, tenant: { ...gym.tenant, roleAccess }, plan: gym.plan, planFeatures };
                        const blocked = await firstBlockingGate(route, req);
                        return blocked ? describeGate(blocked) : "allowed";
                    };
                    const accessFor = (gym) => [...accessControl.resolveEffectiveKeys(user, { roleAccess, planFeatures: getEffectiveFeatures(gym.tenant, gym.plan) })].sort().join(",");
                    const label = `${key} | ${role}${roleAccess ? " (all areas)" : ""}`;
                    if (accessFor(added) !== accessFor(inPlan)) problems.push(`${label}: access list differs when added for the gym`);
                    if (accessFor(trial) !== accessFor(inPlan)) problems.push(`${label}: access list differs during a trial`);
                    for (const route of keyRoutes) {
                        checked += 1;
                        const expected = await outcome(inPlan, route);
                        const where = `${route.method} ${route.file} ${route.path}`;
                        const viaAdd = await outcome(added, route);
                        if (viaAdd !== expected) problems.push(`${label}: ${where} is ${viaAdd} when added for the gym, ${expected} in plan`);
                        const viaTrial = await outcome(trial, route);
                        if (viaTrial !== expected) problems.push(`${label}: ${where} is ${viaTrial} during a trial, ${expected} in plan`);
                        if (await outcome(removed, route) === "allowed") problems.push(`${label}: ${where} still allowed after the platform removed ${key}`);
                    }
                }
            }
        }
        expect(checked).toBeGreaterThan(1000);
        expect(problems, problems.slice(0, 25).join("\n")).toEqual([]);
    });

    it("keeps each staff feature's area tied to a plan key the platform controls", () => {
        const loose = ACCESS_CATALOG
            .filter((feature) => feature.planFeature && featureArea(feature.key))
            .filter((feature) => !LIVE.has(AREAS.find((area) => area.key === featureArea(feature.key)).planFeature))
            .map((feature) => feature.key);
        expect(loose).toEqual([]);
    });

    for (const role of STAFF_ROLES.filter((r) => r !== "General Manager")) {
        it(`${role}: a platform role add-on lets the gym create that role`, () => {
            const plan = { features: LIVE_KEYS, allowedRoles: ["Owner", "General Manager"] };
            const tenant = { roleOverrides: { add: [role], remove: [] } };
            const effective = getEffectiveRoles(tenant, plan);
            expect(effective).toContain(role);
            expect(creatableRolesFor({ role: "Owner" }, effective)).toContain(role);

            let refused = false;
            const res = { status() { refused = true; return this; }, json() { return this; } };
            expect(respondIfRoleNotInPlan({ tenant, plan }, res, role)).toBe(false);
            expect(refused).toBe(false);

            const removed = { roleOverrides: { add: [], remove: [role] } };
            const fullPlan = { features: LIVE_KEYS, allowedRoles: ["Owner", ...STAFF_ROLES] };
            expect(respondIfRoleNotInPlan({ tenant: removed, plan: fullPlan }, { status() { return this; }, json() { return this; } }, role)).toBe(true);
        });
    }
});
