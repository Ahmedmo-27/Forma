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

const coach = () => staff("Coach");

describe("Coach", () => {
    it("defaults to sessions, assigned members, and coach notes", () => {
        expectKeys("Coach", [
            "member_profile",
            "request_assignment",
            "request_takeover",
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
            "coach_notes",
            "packages_create",
            "edit_member_name_gender",
        ]);
        expectAreas("Coach", ["members", "sales", "packages", "coaching"]);
        expectList("Coach", "scoped");
    });

    it("can check in a session and write coach notes", () => {
        const user = coach();
        expectAllowed("coach_checkin", ["Coach", "Head Coach"], user);
        expectAllowed("assign_pt", ["Coach", "Head Coach"], user);
        expectAllowed("coach_notes", ["Coach", "Head Coach"], user);
        expectAllowed("my_transfers", ["Coach", "Head Coach"], user);
        expectAllowed("coach_foods", ["Coach", "Head Coach"], user);
        expectAllowed("coach_exercises", ["Coach", "Head Coach"], user);
        expectAllowed("coach_clients", ["Coach", "Head Coach"], user);
        expectAllowed("coach_members", ["Coach", "Head Coach"], user);
        expectAllowed("member_profile", ["Receptionist", "Owner", "Sales", "Sales Manager", "Coach", "Head Coach", "Accountant"], user);
    });

    it("can create packages but cannot update, delete, refund, or move members between coaches", () => {
        const user = coach();
        expectAllowed("packages_create", ["Owner", "General Manager", "Sales Manager", "Sales", "Head Coach", "Coach", "Receptionist", "Accountant"], user);
        expectDenied("packages", ["Owner", "Sales Manager"], user);
        expectDenied("packages_update", ["Owner", "Sales Manager", "General Manager"], user);
        expectDenied("packages_delete", ["Owner", "Sales Manager", "General Manager"], user);
        expectDenied("refunds", ["Owner", "Accountant"], user);
        expectDenied("coach_transfer", ["Head Coach", "Owner"], user);
        expectDenied("settings", ["Owner"], user);
        expectDenied("staff", ["Sales Manager", "Owner", "Head Coach"], user);
    });

    it("cannot check in a session after the owner removes coaching", () => {
        expectDenied(
            "coach_checkin",
            ["Coach", "Head Coach"],
            coach(),
            checklist("Coach", ["members"])
        );
    });
});
