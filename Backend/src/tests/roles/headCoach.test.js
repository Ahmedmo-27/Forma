import { describe, it, expect } from "vitest";
import { TENANT_GUARDS } from "../../../../Frontend/src/lib/tenantGuards.js";
import {
    checklist,
    expectAllowed,
    expectAreas,
    expectDenied,
    expectKeys,
    expectList,
    readSource,
    staff,
} from "./helpers.js";

const lead = () => staff("Head Coach");

describe("Head Coach", () => {
    it("defaults to the coach team, staff, and transfers", () => {
        expectKeys("Head Coach", [
            "payroll_team",
            "members",
            "member_profile",
            "management",
            "whatsapp_templates",
            "reports",
            "coach_dashboard",
            "coach_members",
            "coach_checkin",
            "class_checkin",
            "assign_pt",
            "my_transfers",
            "coach_foods",
            "coach_exercises",
            "coach_clients",
            "coach_templates_save",
            "coach_templates_delete",
            "coach_notes",
            "coach_team",
            "pt_report",
            "coach_staff",
            "coach_transfer",
            "coach_targets",
            "coach_attendance",
            "access_control",
            "packages_create",
            "edit_member_name_gender",
        ]);
        expectAreas("Head Coach", ["members", "whatsapp", "packages", "reports", "coaching", "staff"]);
        expectList("Head Coach", "scoped");
    });

    it("can transfer coaches, open a member by id, and manage coach staff", () => {
        const members = readSource("routes", "membersRoutes.js");
        expect(members).toContain(
            'allowRoles("member_profile", "Receptionist", "Owner", "Sales", "Sales Manager", "Coach", "Head Coach", "Accountant", "General Manager")'
        );
        const profile = TENANT_GUARDS.find((guard) => guard.path === "/members/:id");
        expect(profile.access).toBe("member_profile");
        expect(profile.roles).toEqual([
            "Receptionist",
            "Owner",
            "Sales",
            "Sales Manager",
            "Coach",
            "Head Coach",
            "Accountant",
            "General Manager",
        ]);
        const user = lead();
        expectAllowed(
            "member_profile",
            ["Receptionist", "Owner", "Sales", "Sales Manager", "Coach", "Head Coach", "Accountant", "General Manager"],
            user
        );
        expectAllowed("coach_transfer", ["Head Coach", "Owner"], user);
        expectAllowed("coach_team", ["Head Coach"], user);
        expectAllowed("coach_staff", ["Head Coach"], user);
        expectAllowed("coach_targets", ["Head Coach"], user);
        expectAllowed("coach_attendance", ["Head Coach"], user);
        expectAllowed("assign_pt", ["Coach", "Head Coach"], user);
        expectAllowed("whatsapp_templates", ["Owner", "Sales Manager", "Accountant", "Head Coach"], user);
    });

    it("can create packages but cannot refund, change roles, or update/delete the catalog", () => {
        const user = lead();
        expectAllowed("packages_create", ["Owner", "General Manager", "Sales Manager", "Sales", "Head Coach", "Coach", "Receptionist", "Accountant"], user);
        expectDenied("refunds", ["Owner", "Accountant"], user);
        expectDenied("change_role", ["Owner", "General Manager", "Sales Manager"], user);
        expectDenied("settings", ["Owner"], user);
        expectDenied("packages", ["Owner", "Sales Manager"], user);
        expectDenied("packages_update", ["Owner", "Sales Manager", "General Manager"], user);
        expectDenied("packages_delete", ["Owner", "Sales Manager", "General Manager"], user);
    });

    it("cannot move members after the owner removes coaching", () => {
        expectDenied(
            "coach_transfer",
            ["Head Coach", "Owner"],
            lead(),
            checklist("Head Coach", ["members", "staff"])
        );
    });
});
