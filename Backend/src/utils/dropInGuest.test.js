import { describe, it, expect, vi, beforeEach } from "vitest";
import mongoose from "mongoose";
import { createRequire } from "module";

// dropInGuest.js uses CommonJS require(); stub the same module instances it sees.
const require = createRequire(import.meta.url);
const Member = require("../models/Member");
const identity = require("./identityUniqueness");
const salesAssignment = require("./salesAssignment");
const coachAssignment = require("./coachAssignment");
const sequence = require("./sequence");
const { resolveDropInGuest, createDropInGuest } = require("./dropInGuest");

const tenantId = new mongoose.Types.ObjectId().toString();
const userId = new mongoose.Types.ObjectId().toString();

function req(body, role = "Receptionist") {
    return { body, user: { id: userId, tenantId, role } };
}

describe("drop-in guest records", () => {
    beforeEach(() => {
        vi.restoreAllMocks();
    });

    it("requires a guest name and phone", async () => {
        expect((await resolveDropInGuest(req({}))).error.code).toBe("GUEST_REQUIRED");
        expect((await resolveDropInGuest(req({ guestPhone: "01000000000" }))).error.code).toBe("GUEST_NAME_REQUIRED");
        expect((await resolveDropInGuest(req({ guestName: "Walk-in" }))).error.code).toBe("GUEST_PHONE_REQUIRED");
    });

    it("rejects an invalid phone with 400", async () => {
        const result = await resolveDropInGuest(req({ guestName: "Walk-in", guestPhone: "abc" }));
        expect(result.error.status).toBe(400);
    });

    it("links to the existing record when the phone is already in the gym", async () => {
        const existing = { _id: new mongoose.Types.ObjectId(), name: "Sara" };
        vi.spyOn(identity, "findPhoneConflict").mockResolvedValue({ kind: "member", doc: existing, phoneKey: "201000000000" });
        vi.spyOn(Member, "findById").mockResolvedValue(existing);

        const result = await resolveDropInGuest(req({ guestName: "Sara A", guestPhone: "01000000000" }));
        expect(result.member).toBe(existing);
        expect(result.linkedExisting).toBe(true);
    });

    it("returns a pending guest for a new phone, then creates a guest record", async () => {
        vi.spyOn(identity, "findPhoneConflict").mockResolvedValue({ kind: null, doc: null, phoneKey: "201000000001" });
        const resolved = await resolveDropInGuest(req({ guestName: " Omar ", guestPhone: "01000000001" }, "Sales"));
        expect(resolved.pendingGuest).toEqual({ name: "Omar", phones: "01000000001", phoneKey: "201000000001" });

        vi.spyOn(salesAssignment, "resolveSalesAssignee").mockImplementation(async (id) => id || "gm-default");
        vi.spyOn(coachAssignment, "resolveCoachAssignee").mockResolvedValue(null);
        vi.spyOn(sequence, "nextSystemId").mockResolvedValue(501);
        const create = vi.spyOn(Member, "create").mockImplementation(async (doc) => ({ _id: "new", ...doc }));

        const guest = await createDropInGuest(req({}, "Sales"), resolved.pendingGuest, "branch1");
        expect(create).toHaveBeenCalledOnce();
        expect(guest).toMatchObject({
            systemId: 501,
            name: "Omar",
            phones: "01000000001",
            phoneKey: "201000000001",
            status: "guest",
            isMember: false,
            assignedSales: "gm-default",
            createdBy: userId,
            createdLocationId: "branch1",
        });
        expect(guest).not.toHaveProperty("locationId");
        expect(guest).not.toHaveProperty("locationIds");
    });

    it("assigns the default rep, not whoever records the guest", async () => {
        vi.spyOn(salesAssignment, "resolveSalesAssignee").mockImplementation(async (id) => id || "gm-default");
        vi.spyOn(coachAssignment, "resolveCoachAssignee").mockResolvedValue(null);
        vi.spyOn(sequence, "nextSystemId").mockResolvedValue(502);
        vi.spyOn(Member, "create").mockImplementation(async (doc) => ({ _id: "new", ...doc }));

        const guest = await createDropInGuest(
            req({}, "Sales Manager"),
            { name: "Nour", phones: "01000000002", phoneKey: "201000000002" },
        );
        expect(guest.assignedSales).toBe("gm-default");
    });
});
