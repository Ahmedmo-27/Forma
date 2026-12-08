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

const desk = () => staff("Receptionist");

describe("Receptionist", () => {
    it("defaults to check-in, the member directory, profiles, and phone numbers", () => {
        expectKeys("Receptionist", ["check_in", "members", "member_profile", "maintenance_checklist", "retail_pos", "view_phones", "packages_create", "edit_member_name_gender", "member_comments"]);
        expectDenied(
            "edit_member_profile",
            ["Sales Manager", "Owner", "General Manager"],
            staff("Receptionist")
        );
        expectAllowed(
            "edit_member_profile",
            ["Sales Manager", "Owner", "General Manager"],
            staff("Receptionist", { featureAccess: { grants: ["edit_member_profile"], revokes: [] } })
        );
        expectAreas("Receptionist", ["checkin", "members", "sales", "packages", "maintenance", "retail"]);
        expectList("Receptionist", "all");
    });

    it("can check members in and add a member", () => {
        const user = desk();
        expectAllowed("check_in", ["Receptionist", "Owner", "Sales Manager", "Sales"], user);
        expectAllowed("members", ["Receptionist", "Owner", "Sales Manager", "Sales"], user);
        expectAllowed("member_profile", ["Receptionist", "Owner", "Sales", "Sales Manager", "Coach", "Head Coach", "Accountant"], user);
    });

    it("can comment on member profiles unless the owner revokes it", () => {
        const roles = ["Owner", "Receptionist"];
        expectAllowed("member_comments", roles, desk());
        expectAllowed("member_comments", roles, staff("Owner"));
        expectAllowed("member_comments", roles, staff("General Manager"));
        expectDenied("member_comments", roles, staff("Sales"));
        expectDenied("member_comments", roles, staff("Coach"));
        expectDenied(
            "member_comments",
            roles,
            staff("Receptionist", { featureAccess: { grants: [], revokes: ["member_comments"] } })
        );
    });

    it("cannot transfer coaches, refund, or open settings", () => {
        const user = desk();
        expectDenied("coach_transfer", ["Head Coach", "Owner"], user);
        expectDenied("refunds", ["Owner", "Accountant"], user);
        expectDenied("settings", ["Owner"], user);
        expectDenied("packages", ["Owner", "Sales Manager"], user);
        expectAllowed("packages_create", ["Owner", "General Manager", "Sales Manager", "Sales", "Head Coach", "Coach", "Receptionist", "Accountant"], user);
        expectDenied("packages_update", ["Owner", "Sales Manager", "General Manager"], user);
        expectDenied("packages_delete", ["Owner", "Sales Manager", "General Manager"], user);
    });

    it("cannot check in after the owner removes that area", () => {
        expectDenied(
            "check_in",
            ["Receptionist", "Owner", "Sales Manager", "Sales"],
            desk(),
            checklist("Receptionist", ["members"])
        );
    });
});
