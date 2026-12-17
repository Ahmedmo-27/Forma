import { describe, expect, it, vi } from "vitest";
import Tenant from "../models/Tenant";
import SessionSlot from "../models/SessionSlot";
import SessionSeries from "../models/SessionSeries";
import { getSchedule } from "../controllers/scheduleController";

function chain(result) {
    const query = {};
    for (const name of ["populate", "select", "sort", "lean"]) query[name] = () => query;
    query.then = (ok, fail) => Promise.resolve(result).then(ok, fail);
    return query;
}

async function scheduleFor(role) {
    const attendees = [{ memberName: "Mona", method: "package" }, { memberName: "Ali", method: "drop_in" }];
    const slot = new SessionSlot({ startAt: new Date(), endAt: new Date(), capacity: 10, attendees });
    vi.spyOn(Tenant, "findById").mockReturnValue(chain({ settings: {}, tenantTypeId: { key: "gym", behavior: { sessionsAndSchedule: true } } }));
    vi.spyOn(SessionSeries, "find").mockReturnValue(chain([]));
    vi.spyOn(SessionSlot, "find").mockReturnValue(chain([slot]));
    const res = { status: vi.fn().mockReturnThis(), json: vi.fn() };
    await getSchedule({ user: { id: "u1", tenantId: "t1", role }, query: { from: "2026-12-17", to: "2026-12-17" } }, res);
    expect(res.status.mock.calls, JSON.stringify(res.json.mock.calls[0])).toEqual([]);
    return JSON.parse(JSON.stringify(res.json.mock.calls[0][0]));
}

describe("GET /schedule for every role", () => {
    it.each(["Coach", "Retail"])("gives a %s the seat count without names", async (role) => {
        const body = await scheduleFor(role);
        expect(body.canSeeAttendance).toBe(false);
        expect(body.slots[0].attendees).toEqual([{}, {}]);
    });

    it.each(["Owner", "Receptionist", "Accountant", "Head Coach", "Sales"])("keeps names for a %s", async (role) => {
        const body = await scheduleFor(role);
        expect(body.canSeeAttendance).toBe(true);
        expect(body.slots[0].attendees.map((a) => a.memberName)).toEqual(["Mona", "Ali"]);
    });
});
