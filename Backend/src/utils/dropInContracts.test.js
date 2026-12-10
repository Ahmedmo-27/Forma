import { describe, it, expect, vi, beforeEach } from "vitest";
import { createRequire } from "module";
import mongoose from "mongoose";

// dropInContracts.js uses CommonJS require(); stub the same module instances it sees.
const require = createRequire(import.meta.url);
const DropIn = require("../models/DropIn");
const { dropInSellerId } = require("./salesCredit");
const { loadDropInContracts, toContractRow } = require("./dropInContracts");

const id = () => new mongoose.Types.ObjectId();
const user = (role, name) => ({ _id: id(), role, name, email: `${name}@x.test` });

function chain(result) {
    const q = {};
    for (const m of ["populate", "sort"]) q[m] = vi.fn().mockReturnValue(q);
    q.lean = vi.fn().mockResolvedValue(result);
    return q;
}

const reception = user("Receptionist", "Desk");
const rep = user("Sales", "Rep");
const otherRep = user("Sales", "Other");

function dropIn(overrides = {}) {
    return {
        _id: id(),
        kind: "session",
        amount: 150,
        listPrice: 150,
        paymentMethod: "cash",
        createdAt: new Date("2026-12-07T10:00:00Z"),
        sessionId: { _id: id(), name: "Yoga Flow" },
        locationId: { _id: id(), name: "Main" },
        slotId: { _id: id(), startAt: new Date("2026-12-08T06:00:00Z") },
        createdBy: reception,
        soldBy: null,
        memberId: { _id: id(), name: "Nour", systemId: 9007, status: "guest", assignedSales: rep },
        ...overrides,
    };
}

describe("drop-ins as contract rows", () => {
    beforeEach(() => vi.restoreAllMocks());

    it("names the stamped seller as the contract's sales person", () => {
        const row = toContractRow(dropIn({ soldBy: otherRep }));
        expect(row.type).toBe("drop_in");
        expect(String(row.salesManager._id)).toBe(String(otherRep._id));
        expect(row.salesManager.name).toBe("Other");
        expect(row.netPaid).toBe(150);
        expect(row.package.name).toBe("Class drop-in · Yoga Flow");
        expect(row.approvedBy.name).toBe("Desk");
    });

    it("falls back to the guest's assigned rep for legacy rows, same as target credit", () => {
        const d = dropIn();
        const row = toContractRow(d);
        expect(String(row.salesManager._id)).toBe(dropInSellerId(d));
        expect(row.salesManager.name).toBe("Rep");
    });

    it("has no sales person for an unlinked desk walk-in", () => {
        const row = toContractRow(dropIn({ memberId: null, guestName: "Old walk-in", kind: "open_gym" }));
        expect(row.salesManager).toBeNull();
        expect(row.member.name).toBe("Old walk-in");
        expect(row.package.name).toBe("Gym drop-in · Open gym");
    });

    it("shows a Sales rep only the drop-ins credited to them or recorded by them", async () => {
        const mine = dropIn({ soldBy: rep });
        const recordedByMe = dropIn({ createdBy: rep, soldBy: otherRep });
        const theirs = dropIn({ soldBy: otherRep });
        vi.spyOn(DropIn, "find").mockReturnValue(chain([mine, recordedByMe, theirs]));

        const rows = await loadDropInContracts({ salesUserId: String(rep._id) });
        expect(rows.map((r) => String(r._id))).toEqual([String(mine._id), String(recordedByMe._id)]);
    });

    it("filters by branch and Cairo date range", async () => {
        const find = vi.spyOn(DropIn, "find").mockReturnValue(chain([]));
        const branch = id();
        await loadDropInContracts({
            dateFrom: "2026-12-01",
            dateTo: "2026-12-07",
            locationFilter: { locationId: branch },
        });
        const filter = find.mock.calls[0][0];
        expect(filter.locationId.$in.map(String)).toEqual([String(branch)]);
        expect(filter.createdAt.$gte.toISOString()).toBe("2026-11-30T22:00:00.000Z");
        expect(filter.createdAt.$lt.toISOString()).toBe("2026-12-07T22:00:00.000Z");
    });
});
