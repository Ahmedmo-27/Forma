import { describe, it, expect, vi, beforeEach } from "vitest";
import mongoose from "mongoose";
import { createRequire } from "module";

const require = createRequire(import.meta.url);
const MaintenanceItem = require("../models/MaintenanceItem");
const MaintenanceLog = require("../models/MaintenanceLog");
const Notification = require("../models/Notification");
const { runWithTenant } = require("../context/tenantContext");
const { completeItem } = require("../controllers/maintenanceController");

const id = () => new mongoose.Types.ObjectId();

function mockRes() {
    return {
        statusCode: 200,
        body: null,
        status(code) { this.statusCode = code; return this; },
        json(body) { this.body = body; return this; },
    };
}

describe("completeItem", () => {
    const tenantId = String(id());
    const itemId = id();
    const locationId = id();

    beforeEach(() => {
        vi.restoreAllMocks();
        vi.spyOn(MaintenanceItem, "findById").mockResolvedValue({ _id: itemId, locationId, active: true });
        vi.spyOn(MaintenanceItem, "find").mockReturnValue({ lean: vi.fn().mockResolvedValue([]) });
        vi.spyOn(Notification, "updateMany").mockResolvedValue({ modifiedCount: 0 });
    });

    it("records the staff member who marked the item done", async () => {
        let saved = null;
        vi.spyOn(MaintenanceLog, "create").mockImplementation(async (doc) => {
            // Run the real schema rules (completedBy is required).
            await new MaintenanceLog({ ...doc, tenantId }).validate();
            saved = { _id: id(), ...doc };
            return saved;
        });
        vi.spyOn(MaintenanceLog, "findById").mockImplementation(() => ({
            populate: () => ({ lean: async () => ({ ...saved, completedBy: { _id: saved.completedBy, name: "Mona" } }) }),
        }));

        // protect() sets req.user.id, never req.user._id.
        const userId = String(id());
        const req = {
            params: { id: String(itemId) },
            body: { notes: "Belt replaced" },
            user: { id: userId, role: "Owner", tenantId, canAccessAllLocations: true },
            tenant: {},
        };
        const res = mockRes();
        await runWithTenant({ tenantId }, () => completeItem(req, res));

        expect(res.statusCode).toBe(201);
        expect(String(saved.completedBy)).toBe(userId);
    });
});
