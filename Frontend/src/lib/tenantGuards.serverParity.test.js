/**
 * QA 2026-12-11 H18: a route's access keys let roles open pages whose API refuses them
 * (Receptionist on /tasks and /tasks/assign, Coach on /sales/requests). With each role's
 * default keys, every route below must admit exactly the roles its server endpoints accept.
 */
import { describe, expect, it } from "vitest";
import { EXPECTED_KEYS, GYM_ROLES } from "../../../Backend/src/tests/roles/expectedAccess.js";
import { canEnterRoute } from "./routeAccess.js";
import { TENANT_GUARDS } from "./tenantGuards.js";

const guard = (path) => TENANT_GUARDS.find((g) => g.path === path);
const userFor = (role) => ({ role, access: [...EXPECTED_KEYS[role]] });

// Roles the backend lets through, with default keys:
// taskRoutes assigningGuard / assignedGuard, salesRequestRoutes GET /.
const SERVER_ALLOWS = {
  "/tasks": ["Owner", "General Manager", "Sales Manager", "Sales", "Head Coach", "Coach"],
  "/tasks/assign": ["Owner", "General Manager", "Sales Manager", "Head Coach"],
  "/tasks/filter": ["Owner", "General Manager", "Sales Manager", "Head Coach"],
  "/tasks/assigned": ["Owner", "General Manager", "Sales Manager", "Sales", "Head Coach", "Coach"],
  "/sales/pipeline": ["Owner", "General Manager", "Sales Manager", "Sales"],
  "/sales/schedule": GYM_ROLES,
  "/sales/requests": ["Owner", "General Manager", "Sales Manager", "Sales"],
};

describe("web routes admit only the roles their API accepts", () => {
  for (const [path, allowed] of Object.entries(SERVER_ALLOWS)) {
    for (const role of GYM_ROLES) {
      const expected = allowed.includes(role);
      it(`${role} ${expected ? "can" : "cannot"} open ${path}`, () => {
        expect(canEnterRoute(userFor(role), guard(path))).toBe(expected);
      });
    }
  }
});
