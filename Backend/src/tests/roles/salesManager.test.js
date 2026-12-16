import { describe, it } from "vitest";
import {
    checklist,
    expectAllowed,
    expectAreas,
    expectDenied,
    expectKeys,
    expectList,
    staff,
} from "./helpers.js";

const manager = () => staff("Sales Manager");

describe("Sales Manager", () => {
    it("defaults to the sales team, staff, transfers, and packages", () => {
        expectKeys("Sales Manager", [
            "payroll_team",
            "check_in",
            "members",
            "member_profile",
            "sales_dashboard",
            "sales_members",
            "management",
            "sales_team",
            "staff",
            "transfer",
            "packages",
            "packages_create",
            "edit_member_name_gender",
            "packages_update",
            "packages_delete",
            "request_package",
            "edit_member_profile",
            "manager_call_center",
            "targets",
            "approve_requests",
            "whatsapp_templates",
            "inbox_view",
            "inbox_reply",
            "reports",
            "contracts",
            "access_control",
            "change_role",
            // Member app push notifications (app_notifications feature).
            "app_push",
        ]);
        expectAreas("Sales Manager", [
            "checkin",
            "members",
            "sales",
            "whatsapp",
            "packages",
            "accounting",
            "reports",
            "staff",
        ]);
        expectList("Sales Manager", "scoped");
    });

    it("can transfer members, edit packages, and approve requests", () => {
        const user = manager();
        expectAllowed("transfer", ["Sales Manager", "Owner"], user);
        expectAllowed("packages", ["Owner", "Sales Manager"], user);
        expectAllowed("packages_create", ["Owner", "General Manager", "Sales Manager", "Sales", "Head Coach", "Coach", "Receptionist", "Accountant"], user);
        expectAllowed("packages_update", ["Owner", "Sales Manager", "General Manager"], user);
        expectAllowed("packages_delete", ["Owner", "Sales Manager", "General Manager"], user);
        expectAllowed("request_package", ["Sales", "Sales Manager"], user);
        expectAllowed("approve_requests", ["Sales Manager", "Owner"], user);
        expectAllowed("staff", ["Sales Manager", "Owner", "Head Coach"], user);
        expectAllowed("targets", ["Sales Manager", "Owner", "General Manager", "Accountant"], user);
        expectAllowed("manager_call_center", ["Sales Manager", "Owner"], user);
        expectDenied("import_members", ["Owner", "General Manager", "Accountant"], user);
    });

    it("cannot bypass package approval until the owner grants it", () => {
        const user = manager();
        expectDenied("bypass_package_approval", ["Accountant", "Owner"], user);
        const granted = staff("Sales Manager", {
            featureAccess: { grants: ["bypass_package_approval"], revokes: [] },
        });
        expectAllowed("bypass_package_approval", ["Accountant", "Owner"], granted);
    });

    it("can change roles, and cannot refund or open coach transfers", () => {
        const user = manager();
        expectDenied("refunds", ["Owner", "Accountant"], user);
        expectAllowed("change_role", ["Owner", "General Manager", "Sales Manager"], user);
        expectDenied("settings", ["Owner"], user);
        expectDenied("coach_transfer", ["Head Coach", "Owner"], user);
    });

    it("cannot transfer members after the owner removes sales tools", () => {
        expectDenied(
            "transfer",
            ["Sales Manager", "Owner"],
            manager(),
            checklist("Sales Manager", ["members", "checkin"])
        );
    });
});
