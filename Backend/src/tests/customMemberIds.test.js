import { describe, it, expect, vi } from "vitest";
import { createRequire } from "module";

const require = createRequire(import.meta.url);
const { createMember, assignPackage } = require("../controllers/memberController");
const { createException } = require("../controllers/packageExceptionController");
const { refuseManualId } = require("../utils/manualMemberId");
const { getFeature } = require("../config/accessCatalog");
const { AREA_KEYS } = require("../config/roleAccess");
const { canEditFeature, groupFeaturesFor, resolveEffectiveKeys } = require("../utils/accessControl");

const KEY = "custom_member_ids";
const OTHERS = ["Sales Manager", "Sales", "Head Coach", "Coach", "Receptionist", "Accountant", "Retail"];
const user = (role, grants = [], revokes = []) => ({ id: "u", role, abilities: {}, featureAccess: { grants, revokes } });
const makeRes = () => ({ status: vi.fn().mockReturnThis(), json: vi.fn() });

describe("custom member IDs", () => {
    it("is on for Owner and General Manager, and off for others until granted", () => {
        const refused = (u, id = 42) => refuseManualId({ user: u }, makeRes(), id, "systemId");
        expect(refused(user("Owner"))).toBe(false);
        expect(refused(user("General Manager"))).toBe(false);
        expect(refused(user("General Manager", [], [KEY]))).toBe(true);
        for (const role of OTHERS) {
            expect(refused(user(role)), role).toBe(true);
            expect(refused(user(role), null), role).toBe(false);
            expect(refused(user(role, [KEY])), role).toBe(false);
        }
    });

    it.each([
        ["adding a person", createMember, { systemId: 42 }],
        ["selling a package", assignPackage, { manualMemberId: 42 }],
        ["requesting a package", createException, { manualMemberId: 42 }],
    ])("refuses a typed id when %s", async (_, handler, body) => {
        const res = makeRes();
        await handler({ body, params: { memberId: "1" }, headers: {}, user: user("Sales") }, res);
        expect(res.status).toHaveBeenCalledWith(403);
        expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ code: "CUSTOM_ID_NOT_ALLOWED" }));
    });

    it("can be switched only by Owner and General Manager", () => {
        const can = (role) => canEditFeature({ role, areas: AREA_KEYS }, getFeature(KEY));
        expect(can("Owner")).toBe(true);
        expect(can("General Manager")).toBe(true);
        for (const role of OTHERS) expect(can(role), role).toBe(false);

        const row = (role) => groupFeaturesFor({ id: "a", role, areas: AREA_KEYS }, user("Sales"))
            .flatMap((group) => group.features).find((f) => f.key === KEY);
        expect(row("General Manager")).toMatchObject({ enabled: false, locked: false });
        expect(row("Sales Manager")).toMatchObject({ enabled: false, locked: true });
    });

    it("does not come along when a role is given whole areas", () => {
        for (const role of OTHERS) {
            const keys = resolveEffectiveKeys(user(role), { roleAccess: { [role]: AREA_KEYS } });
            expect(keys.has(KEY), role).toBe(false);
        }
    });
});
