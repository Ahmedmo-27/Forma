import { describe, it, expect, vi, beforeEach } from "vitest";
import mongoose from "mongoose";
import Member from "../models/Member";
import Location from "../models/Location";
import { updateMember } from "../controllers/memberController";

describe("updateMember edit_member_profile access", () => {
    const locationB = new mongoose.Types.ObjectId();
    const tenantId = new mongoose.Types.ObjectId().toString();

    function makeMember(overrides = {}) {
        return {
            _id: new mongoose.Types.ObjectId(),
            systemId: 42,
            name: "Nour Mahmoud",
            phones: "01000000000",
            phoneKey: "01000000000",
            gender: "female",
            birthdate: null,
            source: "Walk in",
            userlog: [],
            toObject() {
                return { ...this };
            },
            save: vi.fn().mockResolvedValue(true),
            ...overrides,
        };
    }

    function makeReqRes({ role, body, grants = [], revokes = [] }) {
        const req = {
            params: { memberId: "42" },
            body,
            user: {
                id: new mongoose.Types.ObjectId().toString(),
                tenantId,
                role,
                featureAccess: { grants, revokes },
                abilities: {},
            },
        };
        const res = {
            status: vi.fn().mockReturnThis(),
            json: vi.fn().mockReturnThis(),
        };
        return { req, res };
    }

    beforeEach(() => {
        vi.restoreAllMocks();
        vi.spyOn(Member, "findOne").mockReturnValue({
            populate: vi.fn().mockResolvedValue(makeMember()),
        });
        vi.spyOn(Location, "findById").mockReturnValue({
            select: vi.fn().mockReturnValue({
                lean: vi.fn().mockResolvedValue({ _id: locationB }),
            }),
        });
    });

    it("never stores a branch on the member, even when one is sent", async () => {
        const member = makeMember();
        Member.findOne.mockReturnValue({ populate: vi.fn().mockResolvedValue(member) });
        const { req, res } = makeReqRes({
            role: "Owner",
            body: { name: "Nour Mahmoud", locationId: String(locationB) },
        });

        await updateMember(req, res);

        expect(res.json).toHaveBeenCalledWith({ message: "Member updated" });
        expect(member).not.toHaveProperty("locationId");
        expect(member).not.toHaveProperty("locationIds");
    });

    it("changes the branch a guest was first added at, only to a branch the editor can reach", async () => {
        const locationA = new mongoose.Types.ObjectId();
        const edit = async (member, createdLocationId, allowedLocationIds = []) => {
            Member.findOne.mockReturnValue({ populate: vi.fn().mockResolvedValue(member) });
            const { req, res } = makeReqRes({ role: "Sales Manager", body: { name: "Nour", createdLocationId } });
            req.user.allowedLocationIds = allowedLocationIds;
            await updateMember(req, res);
            return res;
        };

        const member = makeMember({ createdLocationId: locationA });
        await edit(member, String(locationB));
        expect(String(member.createdLocationId)).toBe(String(locationB));

        await edit(member, null);
        expect(member.createdLocationId).toBeNull();

        const other = makeMember({ createdLocationId: locationA });
        const refused = await edit(other, String(locationB), [locationA]);
        expect(refused.status).toHaveBeenCalledWith(403);
        expect(other.save).not.toHaveBeenCalled();

        // Saving other fields still works when the stored branch is out of reach.
        const kept = await edit(other, String(locationA), [locationB]);
        expect(kept.status).not.toHaveBeenCalled();
        expect(other.createdLocationId).toBe(locationA);
    });

    it("leaves the branch alone when it is not sent", async () => {
        const member = makeMember({ createdLocationId: locationB });
        Member.findOne.mockReturnValue({ populate: vi.fn().mockResolvedValue(member) });
        const { req, res } = makeReqRes({ role: "Owner", body: { name: "Nour" } });
        await updateMember(req, res);
        expect(member.createdLocationId).toBe(locationB);
    });

    it("lets every role edit name and gender by default (edit_member_name_gender)", async () => {
        for (const role of ["Sales", "Receptionist", "Accountant"]) {
            const member = makeMember();
            Member.findOne.mockReturnValue({
                populate: vi.fn().mockResolvedValue(member),
            });
            const { req, res } = makeReqRes({
                role,
                body: { name: "New Name", gender: "male" },
            });

            await updateMember(req, res);

            expect(res.status).not.toHaveBeenCalled();
            expect(res.json).toHaveBeenCalledWith({ message: "Member updated" });
            expect(member.name).toBe("New Name");
            expect(member.gender).toBe("male");
            expect(member.source).toBe("Walk in");
            expect(member.save).toHaveBeenCalled();
        }
    });

    it("blocks Sales from changing other personal fields without edit_member_profile", async () => {
        const { req, res } = makeReqRes({
            role: "Sales",
            body: { name: "New Name", gender: "male", source: "referral" },
        });

        await updateMember(req, res);

        expect(res.status).toHaveBeenCalledWith(403);
        expect(res.json).toHaveBeenCalledWith({ message: "Not allowed to edit member profile" });
    });

    it("blocks name/gender edit when edit_member_name_gender is revoked", async () => {
        const { req, res } = makeReqRes({
            role: "Sales",
            revokes: ["edit_member_name_gender"],
            body: { name: "New Name", gender: "male" },
        });

        await updateMember(req, res);

        expect(res.status).toHaveBeenCalledWith(403);
        expect(res.json).toHaveBeenCalledWith({ message: "Not allowed to edit member profile" });
    });

    it("blocks Receptionist from any update without the ability", async () => {
        const { req, res } = makeReqRes({
            role: "Receptionist",
            body: { locationId: String(locationB) },
        });

        await updateMember(req, res);

        expect(res.status).toHaveBeenCalledWith(403);
        expect(res.json).toHaveBeenCalledWith({ message: "Not allowed to edit member profile" });
    });

    it("lets Sales with a grant update personal details", async () => {
        const member = makeMember();
        Member.findOne.mockReturnValue({
            populate: vi.fn().mockResolvedValue(member),
        });
        const { req, res } = makeReqRes({
            role: "Sales",
            grants: ["edit_member_profile"],
            body: {
                name: "Updated Name",
                gender: "male",
                birthdate: null,
                source: "referral",
            },
        });

        await updateMember(req, res);

        expect(res.status).not.toHaveBeenCalled();
        expect(res.json).toHaveBeenCalledWith({ message: "Member updated" });
        expect(member.name).toBe("Updated Name");
        expect(member.gender).toBe("male");
        expect(member.source).toBe("referral");
        expect(member.save).toHaveBeenCalled();
    });

    it("lets Sales Manager update personal details by default", async () => {
        const member = makeMember();
        Member.findOne.mockReturnValue({
            populate: vi.fn().mockResolvedValue(member),
        });
        const { req, res } = makeReqRes({
            role: "Sales Manager",
            body: {
                name: "Manager Edit",
                gender: "female",
                birthdate: null,
                source: "Walk in",
            },
        });

        await updateMember(req, res);

        expect(res.status).not.toHaveBeenCalled();
        expect(member.name).toBe("Manager Edit");
        expect(member.save).toHaveBeenCalled();
    });
});
