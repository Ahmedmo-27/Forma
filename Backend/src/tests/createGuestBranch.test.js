import { describe, it, expect, vi, beforeEach } from "vitest";
import { createRequire } from "module";
import mongoose from "mongoose";

const require = createRequire(import.meta.url);
const Member = require("../models/Member");
const Location = require("../models/Location");
const User = require("../models/User");
const AuditLog = require("../models/AuditLog");
const { createMember } = require("../controllers/memberController");

const [X, Y] = [1, 2].map(() => new mongoose.Types.ObjectId());
const query = (value) => {
    const q = { then: (ok, fail) => Promise.resolve(value).then(ok, fail) };
    for (const m of ["select", "sort", "lean", "populate", "limit", "exec"]) q[m] = () => q;
    return q;
};

async function add(body, { role = "Owner", locationScope, allowedLocationIds, grants = [] } = {}) {
    const res = { status: vi.fn().mockReturnThis(), json: vi.fn() };
    await createMember({
        body: { name: "Sara", phones: "01012345678", systemId: 900, ...body },
        user: { id: String(new mongoose.Types.ObjectId()), tenantId: new mongoose.Types.ObjectId(), role, allowedLocationIds, featureAccess: { grants, revokes: [] } },
        planFeatures: ["multi_branches"],
        locationScope,
        headers: {},
    }, res);
    return res;
}

describe("adding a guest records the branch", () => {
    let create;
    beforeEach(() => {
        vi.restoreAllMocks();
        vi.spyOn(Member, "findOne").mockReturnValue(query(null));
        vi.spyOn(Member, "exists").mockReturnValue(query(null));
        vi.spyOn(User, "findOne").mockReturnValue(query(null));
        vi.spyOn(User, "find").mockReturnValue(query([]));
        vi.spyOn(User, "findById").mockReturnValue(query(null));
        vi.spyOn(AuditLog, "create").mockResolvedValue({});
        vi.spyOn(Location, "find").mockReturnValue(query([{ _id: X }, { _id: Y }]));
        vi.spyOn(Location, "findById").mockImplementation((id) => query({ _id: id }));
        create = vi.spyOn(Member, "create").mockImplementation(async (doc) => ({ _id: new mongoose.Types.ObjectId(), ...doc }));
    });

    it("uses the picked branch, then the navbar branch", async () => {
        const res = await add({ locationId: String(Y) }, { locationScope: { mode: "one", locationId: String(X) } });
        expect(res.status).toHaveBeenCalledWith(201);
        expect(String(create.mock.calls[0][0].createdLocationId)).toBe(String(Y));
        await add({}, { locationScope: { mode: "one", locationId: String(X) } });
        expect(String(create.mock.calls[1][0].createdLocationId)).toBe(String(X));
    });

    it("asks which GM when the gym has several and no rep was picked", async () => {
        const [a, b] = [1, 2].map((n) => ({ _id: new mongoose.Types.ObjectId(), name: `GM ${n}` }));
        User.find.mockReturnValue(query([a, b]));
        const asked = await add({});
        expect(asked.status).toHaveBeenCalledWith(409);
        expect(asked.json.mock.calls[0][0]).toMatchObject({ code: "GM_CHOICE_REQUIRED", generalManagers: [a, b] });
        expect(create).not.toHaveBeenCalled();

        await add({ assignedSales: String(b._id) });
        expect(create.mock.calls[0][0].assignedSales).toBe(String(b._id));

        User.find.mockReturnValue(query([a]));
        await add({});
        expect(create.mock.calls[1][0].assignedSales).toBe(a._id);
    });

    it("still adds the person when no branch is known, and refuses one out of reach", async () => {
        await add({});
        expect(create.mock.calls[0][0].createdLocationId).toBeNull();
        const refused = await add({ locationId: String(Y) }, { role: "Receptionist", allowedLocationIds: [X], grants: ["custom_member_ids"] });
        expect(refused.status).toHaveBeenCalledWith(403);
        expect(create).toHaveBeenCalledOnce();
    });
});
