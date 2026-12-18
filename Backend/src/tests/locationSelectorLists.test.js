import { describe, it, expect, vi, afterEach } from "vitest";
import { createRequire } from "module";
import mongoose from "mongoose";

const require = createRequire(import.meta.url);
const DropIn = require("../models/DropIn");
const Tenant = require("../models/Tenant");
const MemberOrder = require("../models/MemberOrder");
const MemberRequest = require("../models/MemberRequest");
const SlotBooking = require("../models/SlotBooking");
const Location = require("../models/Location");
const { listLocations } = require("../controllers/locationController");
const { listDropIns } = require("../controllers/dropInController");
const { listAppOrders, listAppBookings, getAppInboxSummary } = require("../controllers/appInboxController");

const branch = new mongoose.Types.ObjectId();

function chain(value) {
    const q = { then: (ok, fail) => Promise.resolve(value).then(ok, fail), exec: () => Promise.resolve(value) };
    for (const m of ["select", "populate", "sort", "limit", "lean"]) q[m] = () => q;
    return q;
}

function request(query = {}, mode = "one") {
    return {
        query,
        user: { id: String(new mongoose.Types.ObjectId()), tenantId: new mongoose.Types.ObjectId(), role: "Owner" },
        locationScope: { mode, locationId: String(branch) },
        locationFilter: mode === "unrestricted" ? {} : { locationId: branch },
    };
}

const response = () => ({ status: vi.fn().mockReturnThis(), json: vi.fn() });

afterEach(() => vi.restoreAllMocks());

describe("lists that follow the navbar branch", () => {
    it("drop-ins use the navbar branch, and an explicit branch wins", async () => {
        vi.spyOn(Tenant, "findById").mockReturnValue(chain({ tenantTypeId: { behavior: { openGymDropIns: true } } }));
        const find = vi.spyOn(DropIn, "find").mockReturnValue(chain([]));
        await listDropIns(request(), response());
        expect(find.mock.calls[0][0].locationId).toBe(branch);
        await listDropIns(request({ locationId: "other" }), response());
        expect(find.mock.calls[1][0].locationId).toBe("other");
        await listDropIns(request({}, "unrestricted"), response());
        expect(find.mock.calls[2][0]).toEqual({});
    });

    it("app orders show this branch's drop-ins plus package orders, which have no branch", async () => {
        const find = vi.spyOn(MemberOrder, "find").mockReturnValue(chain([]));
        await listAppOrders(request(), response());
        expect(find.mock.calls[0][0].$or).toEqual([{ "item.locationId": branch }, { "item.locationId": null }]);
        await listAppOrders(request({}, "unrestricted"), response());
        expect(find.mock.calls[1][0].$or).toBeUndefined();
    });

    it("app bookings follow the branch unless one class is asked for", async () => {
        const find = vi.spyOn(SlotBooking, "find").mockReturnValue(chain([]));
        await listAppBookings(request(), response());
        expect(find.mock.calls[0][0].locationId).toBe(branch);
        await listAppBookings(request({ slotId: String(new mongoose.Types.ObjectId()) }), response());
        expect(find.mock.calls[1][0].locationId).toBeUndefined();
    });

    it("inbox badges use the same rule as the lists", async () => {
        const orders = vi.spyOn(MemberOrder, "countDocuments").mockReturnValue(chain(0));
        const bookings = vi.spyOn(SlotBooking, "countDocuments").mockReturnValue(chain(0));
        const requests = vi.spyOn(MemberRequest, "countDocuments").mockReturnValue(chain(0));
        await getAppInboxSummary(request(), response());
        for (const [filter] of orders.mock.calls) expect(filter.$or).toHaveLength(2);
        expect(bookings.mock.calls[0][0].locationId).toBe(branch);
        expect(requests.mock.calls[0][0]).toEqual({ status: "pending", type: { $ne: "pt_interest" } });
    });
});

describe("branch list", () => {
    it("totalLocations counts every branch of the gym, also for staff limited to one", async () => {
        const other = new mongoose.Types.ObjectId();
        vi.spyOn(Location, "find").mockReturnValue(chain([{ _id: branch, name: "A" }, { _id: other, name: "B" }]));
        vi.spyOn(Tenant, "findById").mockReturnValue(chain({ settings: {} }));
        const req = request();
        req.user = { ...req.user, role: "General Manager", allowedLocationIds: [String(branch)] };
        const res = response();
        await listLocations(req, res);
        const body = res.json.mock.calls[0][0];
        expect(body.locations).toHaveLength(1);
        expect(body.totalLocations).toBe(2);
    });
});
