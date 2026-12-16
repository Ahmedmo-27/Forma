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

const books = () => staff("Accountant");

describe("Accountant", () => {
    it("defaults to the ledger, contracts, refunds, and package approvals", () => {
        expectKeys("Accountant", [
            "staff_attendance",
            "members",
            "member_profile",
            "sales_team",
            "targets",
            "whatsapp_templates",
            "reports",
            "accounting_dashboard",
            "contracts",
            "package_approvals",
            "refunds",
            "package_transfers",
            "retail_reports",
            "packages_create",
            "edit_member_name_gender",
            "import_members",
        ]);
        expectAreas("Accountant", ["members", "sales", "whatsapp", "packages", "excel_import", "accounting", "exception_approvals", "reports", "retail"]);
        expectList("Accountant", "all");
    });

    it("can refund, approve package exceptions, and read contracts", () => {
        const user = books();
        expectAllowed("refunds", ["Owner", "Accountant"], user);
        expectAllowed("package_approvals", ["Accountant", "Owner", "General Manager"], user);
        expectAllowed("contracts", ["Accountant", "Owner", "Sales Manager", "Sales"], user);
        expectAllowed("accounting_dashboard", ["Accountant", "Owner"], user);
        expectAllowed("targets", ["Sales Manager", "Owner", "General Manager", "Accountant"], user);
        expectAllowed("sales_team", ["Sales Manager", "Owner", "Accountant"], user);
        expectAllowed("reports", ["Owner", "Sales Manager", "Sales", "Head Coach", "Accountant"], user);
    });

    it("can create packages but cannot change roles, update/delete the catalog, or open gym settings", () => {
        const user = books();
        expectAllowed("packages_create", ["Owner", "General Manager", "Sales Manager", "Sales", "Head Coach", "Coach", "Receptionist", "Accountant"], user);
        expectDenied("change_role", ["Owner", "General Manager", "Sales Manager"], user);
        expectDenied("packages", ["Owner", "Sales Manager"], user);
        expectDenied("packages_update", ["Owner", "Sales Manager", "General Manager"], user);
        expectDenied("packages_delete", ["Owner", "Sales Manager", "General Manager"], user);
        expectDenied("settings", ["Owner"], user);
        expectDenied("check_in", ["Receptionist", "Owner", "Sales Manager", "Sales"], user);
    });

    it("cannot refund after the owner removes accounting", () => {
        expectDenied(
            "refunds",
            ["Owner", "Accountant"],
            books(),
            checklist("Accountant", ["members"])
        );
    });
});
