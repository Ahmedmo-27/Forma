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

const rep = () => staff("Sales");

describe("Sales", () => {
    it("defaults to the pipeline, call center, comments, and reports", () => {
        expectKeys("Sales", [
            "check_in",
            "member_profile",
            "sales_dashboard",
            "sales_members",
            "my_call_center",
            "comments",
            "request_assignment",
            "request_takeover",
            "request_package",
            "whatsapp_send",
            "inbox_view",
            "inbox_reply",
            "view_phones",
            "reports",
            "contracts",
            "packages_create",
            "import_members",
        ]);
        expectAreas("Sales", ["checkin", "members", "sales", "whatsapp", "packages", "excel_import", "accounting", "reports"]);
        expectList("Sales", "scoped");
    });

    it("can open the sales home, personal call center, and check-in", () => {
        const user = rep();
        expectAllowed("sales_dashboard", ["Sales", "Sales Manager", "Owner"], user);
        expectAllowed("my_call_center", ["Sales"], user);
        expectAllowed("comments", ["Owner", "Sales", "Sales Manager", "Coach", "Head Coach"], user);
        expectAllowed("check_in", ["Receptionist", "Owner", "Sales Manager", "Sales"], user);
        expectAllowed("sales_members", ["Sales", "Sales Manager", "Owner"], user);
        expectAllowed("contracts", ["Accountant", "Owner", "Sales Manager", "Sales"], user);
        expectAllowed(
            "member_profile",
            ["Receptionist", "Owner", "Sales", "Sales Manager", "Coach", "Head Coach", "Accountant", "General Manager"],
            user
        );
    });

    it("can create catalog packages and request assignment, but cannot update, delete, or approve", () => {
        const user = rep();
        expectAllowed("request_package", ["Sales", "Sales Manager"], user);
        expectAllowed("packages_create", ["Owner", "General Manager", "Sales Manager", "Sales", "Head Coach", "Coach", "Receptionist", "Accountant"], user);
        expectDenied("packages_update", ["Owner", "Sales Manager", "General Manager"], user);
        expectDenied("packages_delete", ["Owner", "Sales Manager", "General Manager"], user);
        expectDenied("refunds", ["Owner", "Accountant"], user);
        expectDenied("packages", ["Owner", "Sales Manager"], user);
        expectDenied("package_approvals", ["Accountant", "Owner", "General Manager"], user);
        expectDenied("bypass_package_approval", ["Accountant", "Owner"], user);
        expectDenied("settings", ["Owner"], user);
        expectDenied("change_role", ["Owner", "General Manager", "Sales Manager"], user);
        expectDenied("transfer", ["Sales Manager", "Owner"], user);
        const grantedUpdate = staff("Sales", {
            featureAccess: { grants: ["packages_update"], revokes: [] },
        });
        expectAllowed("packages_update", ["Owner", "Sales Manager", "General Manager"], grantedUpdate);
    });

    it("cannot edit member profiles until a manager grants the ability", () => {
        const user = rep();
        expectDenied("edit_member_profile", ["Sales Manager", "Owner", "General Manager"], user);
        const granted = staff("Sales", {
            featureAccess: { grants: ["edit_member_profile"], revokes: [] },
        });
        expectAllowed("edit_member_profile", ["Sales Manager", "Owner", "General Manager"], granted);
    });

    it("cannot open the call center after the owner removes sales", () => {
        expectDenied(
            "my_call_center",
            ["Sales"],
            rep(),
            checklist("Sales", ["checkin", "members", "reports"])
        );
    });
});
