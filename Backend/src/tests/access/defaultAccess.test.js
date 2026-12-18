/**
 * Default access (no extras): routes whose feature key a role has by default,
 * but whose role list leaves that role out.
 *
 * Each one was traced to the app and is either kept away from that role in the
 * UI on purpose, or has no caller. A new mismatch fails this test: check
 * whether the app offers the action to that role. If it does, fix the route or
 * hide the action; if it does not, add it below with the reason.
 */
import { describe, expect, it } from "vitest";
import { firstBlockingGate, loadRouteGates, nodeRequire } from "./gateInventory.js";

const accessControl = nodeRequire("utils/accessControl.js");
const { hasExtraAccess } = nodeRequire("middleware/accessMiddleware.js");

const ROLES = ["Owner", "General Manager", "Sales Manager", "Sales", "Head Coach", "Coach", "Receptionist", "Accountant", "Retail"];

const REVIEWED = {
    // PT requests are the head coach's and managers' to assign; a Coach opens the same page for their own app profile only.
    "ptAppRoutes.js GET /requests": ["Coach"],
    "ptAppRoutes.js POST /requests/:id/review": ["Coach"],
    // InBody entry/progress is reception + coaches + managers (COACHING_PLANS_PLAN §6.3); the Progress tab is hidden from sales/accounting.
    "bodyMeasurementRoutes.js POST /": ["Sales Manager", "Sales", "Accountant"],
    "bodyMeasurementRoutes.js POST /scan": ["Sales Manager", "Sales", "Accountant"],
    "bodyMeasurementRoutes.js GET /member/:memberId": ["Sales Manager", "Sales", "Accountant"],
    "bodyMeasurementRoutes.js PATCH /:id": ["Sales Manager", "Sales", "Accountant"],
    "bodyMeasurementRoutes.js DELETE /:id": ["Sales Manager", "Sales", "Accountant"],
    "bodyMeasurementRoutes.js POST /:id/photo": ["Sales Manager", "Sales", "Accountant"],
    "bodyMeasurementRoutes.js GET /:id/photo": ["Sales Manager", "Sales", "Accountant"],
    "bodyMeasurementRoutes.js DELETE /:id/photo": ["Sales Manager", "Sales", "Accountant"],
    // Receptionist gets `comments` only to add notes on a member's Call Center tab; the all-notes list is a sales/manager view.
    "membersRoutes.js GET /all-notes": ["Receptionist"],
    // Analytics and BI pages are guarded to ANALYTICS_ROLES in tenantGuards, so Sales and Head Coach never open them.
    "analyticsRoutes.js GET /attendance": ["Sales"],
    "analyticsRoutes.js GET /churn": ["Sales", "Head Coach"],
    "analyticsRoutes.js GET /cohorts": ["Sales", "Head Coach"],
    "analyticsRoutes.js GET /executive": ["Sales", "Head Coach"],
    "analyticsRoutes.js GET /forecast": ["Sales", "Head Coach"],
    "analyticsRoutes.js GET /funnel": ["Sales", "Head Coach"],
    "biRoutes.js GET /cohorts": ["Sales"],
    "biRoutes.js GET /export": ["Sales"],
    "biRoutes.js GET /forecast": ["Sales"],
    "biRoutes.js GET /funnel": ["Head Coach"],
    "biRoutes.js GET /heatmap": ["Sales"],
    "biRoutes.js GET /insights": ["Sales"],
    "biRoutes.js GET /objectives": ["Sales"],
    "biRoutes.js PATCH /objectives/:id": ["Sales"],
    "biRoutes.js POST /insights/:id/dismiss": ["Sales"],
    "biRoutes.js POST /insights/:id/objective": ["Sales"],
    "biRoutes.js POST /objectives": ["Sales"],
    "biRoutes.js POST /objectives/suggest": ["Sales"],
    // Owner/GM only; no app caller.
    "biRoutes.js POST /rebuild": ["Sales Manager", "Sales", "Head Coach", "Accountant"],
    // Sales files sales requests, coaches file coach requests.
    "coachRequestRoutes.js POST /": ["Sales"],
    "salesRequestRoutes.js POST /": ["Coach"],
    // Managers remove channels; no app caller.
    "inboxRoutes.js DELETE /channels/:id": ["Sales"],
    // Photo upload is shown to Accountant only (ProfilePhotoUpload).
    "membersRoutes.js DELETE /:memberId/photo": ["Sales Manager", "Head Coach"],
    "membersRoutes.js PATCH /:memberId/photo": ["Sales Manager", "Head Coach"],
    // Member App access button is shown to front desk, sales and managers only.
    "membersRoutes.js DELETE /:memberId/portal-access": ["Head Coach"],
    "membersRoutes.js GET /:memberId/portal-access": ["Head Coach", "Accountant"],
    "membersRoutes.js POST /:memberId/portal-access": ["Head Coach", "Accountant"],
    // Contract button is hidden for coaches (PackagesTab canOpenContract).
    "membersRoutes.js GET /:memberId/subscriptions/:subscriptionId/signature": ["Head Coach", "Coach"],
    "membersRoutes.js POST /:memberId/subscriptions/:subscriptionId/signature": ["Head Coach", "Coach"],
    // Alerts, freeze, invitations and sales-rep assignment are front desk and sales actions (role lists in their tabs).
    "membersRoutes.js PATCH /:memberId/alerts/:alertId/deactivate": ["Head Coach", "Accountant"],
    "membersRoutes.js POST /:memberId/alerts": ["Head Coach", "Accountant"],
    "membersRoutes.js PATCH /:memberId/assign-sales": ["Head Coach", "Accountant"],
    "membersRoutes.js PATCH /:memberId/freeze": ["Head Coach", "Accountant"],
    "membersRoutes.js POST /:memberId/invitations": ["Head Coach", "Accountant"],
    // Add Person is shown to front desk, sales and managers only.
    "membersRoutes.js POST /": ["Head Coach", "Accountant"],
    // Contract review is CONTRACT_REVIEW_ROLES in the app.
    "membersRoutes.js POST /:memberId/subscriptions/:subscriptionId/review": ["Sales"],
    // Staff lists are loaded only by manager screens; coaches never call them.
    "userRoutes.js GET /coach-team": ["Coach"],
    "userRoutes.js GET /sales": ["Coach"],
    "userRoutes.js GET /sales-reps": ["Accountant"],
    // Managers' dashboards use the manager revenue endpoints instead.
    "userRoutes.js GET /my-subscriptions": ["Sales Manager"],
    "userRoutes.js GET /sales-revenue": ["Sales Manager"],
    // Sales and Head Coach have no revenue screens; the Targets page needs `targets`.
    "userRoutes.js GET /sales-manager/revenue": ["Sales", "Head Coach"],
    "userRoutes.js GET /sales-manager/subscriptions": ["Sales", "Head Coach"],
    // Per-person area boxes (UserAreaAccess) are Owner/GM only; managers use feature toggles.
    "userRoutes.js PATCH /:id/access": ["Sales Manager", "Head Coach"],
};

describe("Default access matches each route's role list", () => {
    const { routes } = loadRouteGates();

    it("refuses no role a route its access list allows, outside the reviewed list", async () => {
        const found = {};
        for (const role of ROLES) {
            const user = { _id: "u1", id: "u1", role, featureAccess: { grants: [], revokes: [] } };
            const access = accessControl.resolveEffectiveKeys(user, { roleAccess: null, planFeatures: null });
            for (const route of routes) {
                const featureGates = route.gates.filter((gate) => gate.kind === "allowRoles" || gate.kind === "allowAny");
                if (!featureGates.length || !featureGates.every((gate) => gate.keys.some((key) => access.has(key)))) continue;
                const req = { user, tenant: { roleAccess: null }, planFeatures: null };
                if (!(await firstBlockingGate(route, req, { kinds: ["allowRoles", "allowAny", "requireAccess", "authorize"] }))) continue;
                const id = `${route.file} ${route.method} ${route.path}`;
                (found[id] = found[id] || []).push(role);
            }
        }
        const unreviewed = Object.entries(found)
            .flatMap(([id, roles]) => roles.filter((role) => !(REVIEWED[id] || []).includes(role)).map((role) => `${role}: ${id}`));
        expect(unreviewed, "New default-access mismatches. Check the app, then fix or add to REVIEWED with a reason").toEqual([]);

        const stale = Object.entries(REVIEWED)
            .flatMap(([id, roles]) => roles.filter((role) => !(found[id] || []).includes(role)).map((role) => `${role}: ${id}`));
        expect(stale, "These reviewed mismatches are gone; remove them from REVIEWED").toEqual([]);
    });

    it("lets controllers that keep their own role list honor an extra", () => {
        const granted = (role, key) => ({
            user: { role, featureAccess: { grants: [key], revokes: [] }, accessOverrides: { add: [], remove: [] } },
            tenant: { roleAccess: null },
            planFeatures: null,
        });
        expect(hasExtraAccess(granted("Receptionist", "sales_dashboard"), "sales_dashboard")).toBe(true);
        expect(hasExtraAccess(granted("Sales", "targets"), "targets")).toBe(true);
        expect(hasExtraAccess(granted("Accountant", "teams_overview"), "teams_overview")).toBe(true);
        // A default is not an extra, and a revoke wins.
        expect(hasExtraAccess(granted("Sales", "sales_dashboard"), "sales_dashboard")).toBe(false);
        const revoked = granted("Receptionist", "sales_dashboard");
        revoked.user.featureAccess = { grants: [], revokes: ["sales_dashboard"] };
        expect(hasExtraAccess(revoked, "sales_dashboard")).toBe(false);
    });
});
