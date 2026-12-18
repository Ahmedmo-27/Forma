import { describe, it, expect, vi, beforeEach } from "vitest";
import mongoose from "mongoose";

const Lead = require("../models/Lead");
const Member = require("../models/Member");
const Notification = require("../models/Notification");
const { runWithTenant } = require("../context/tenantContext");
const { addLocalDays } = require("../services/bi/time");
const { wonAt, syncLeads, remindCurrentTenant } = require("../services/leadService");
const { getBoard, getFollowUps, updateLead, addActivity, createLead } = require("../controllers/leadController");
const { updateLeadSchema, createLeadSchema } = require("../validation/leadSchemas");

const oid = () => new mongoose.Types.ObjectId();
const tenantId = String(oid());
const inGym = (fn) => runWithTenant({ tenantId, tenantSlug: "gym" }, fn);
const TODAY = "2026-12-17";
const opened = new Date("2026-12-10T10:00:00Z");
const later = new Date("2026-12-12T10:00:00Z");

function query(result) {
    const q = { select: () => q, populate: () => q, batchSize: () => q, sort: () => q, limit: () => q, lean: () => q, then: (ok, bad) => Promise.resolve(result).then(ok, bad) };
    return q;
}

function mockRes() {
    const res = {};
    res.status = vi.fn(() => res);
    res.json = vi.fn(() => res);
    return res;
}

beforeEach(() => vi.restoreAllMocks());

describe("wonAt", () => {
    const lead = { type: "renewal", createdAt: opened };

    it("is the first sale after the lead opened", () => {
        const member = { status: "active", subscriptions: [{ createdAt: new Date("2026-01-01") }, { createdAt: new Date("2026-12-14") }, { createdAt: later }] };
        expect(wonAt(lead, member)).toEqual(later);
    });

    it("ignores older, refunded, cancelled and denied sales", () => {
        const subscriptions = [{ createdAt: new Date("2026-01-01") }, { createdAt: later, refunded: true }, { createdAt: later, cancelled: true }, { createdAt: later, reviewStatus: "denied" }];
        expect(wonAt(lead, { status: "active", subscriptions })).toBeNull();
    });

    it("needs a PT sale to win a PT lead", () => {
        const pt = { type: "pt_interest", createdAt: opened };
        expect(wonAt(pt, { status: "active", subscriptions: [{ createdAt: later }], pt_subscriptions: [] })).toBeNull();
        expect(wonAt(pt, { status: "active", pt_subscriptions: [{ createdAt: later }] })).toEqual(later);
    });

    it("closes a guest lead when an import made them a member with backdated sales", () => {
        const member = { status: "active", subscriptions: [{ createdAt: new Date("2026-01-01") }] };
        expect(wonAt({ type: "new_guest", createdAt: opened }, member, later)).toEqual(later);
    });
});

describe("syncLeads", () => {
    function records({ guests = [], known = [], open = [] }) {
        vi.spyOn(Member, "find").mockReturnValue(query(guests));
        vi.spyOn(Lead, "distinct").mockResolvedValue(known);
        vi.spyOn(Lead, "find").mockReturnValue(query(open));
        return vi.spyOn(Lead, "bulkWrite").mockResolvedValue({});
    }

    it("adds only guests who never had a lead, due tomorrow with their rep", async () => {
        const [rep, fresh, lostBefore] = [oid(), oid(), oid()];
        const write = records({ guests: [{ _id: fresh, assignedSales: rep }, { _id: lostBefore }], known: [lostBefore] });
        await syncLeads(TODAY, new Date("2026-12-17T10:00:00Z"));
        expect(Member.find.mock.calls[0][0].createdAt).toEqual({ $gte: new Date("2026-09-18T10:00:00Z") });
        expect(write.mock.calls[0][0]).toEqual([
            { insertOne: { document: { member: fresh, type: "new_guest", owner: rep, nextStepOn: "2026-12-18" } } },
        ]);
    });

    it("follows a transfer, closes a sale as won, and drops leads of deleted members", async () => {
        const [oldRep, newRep] = [oid(), oid()];
        const lead = (extra) => ({ _id: oid(), type: "new_guest", owner: oldRep, createdAt: opened, ...extra });
        const moved = lead({ member: { status: "guest", assignedSales: newRep } });
        const sold = lead({ member: { status: "active", assignedSales: oldRep, subscriptions: [{ createdAt: later }] } });
        const gone = lead({ member: null });
        const same = lead({ member: { status: "guest", assignedSales: oldRep } });
        const write = records({ open: [moved, sold, gone, same] });
        await syncLeads(TODAY);
        const ops = write.mock.calls[0][0];
        expect(ops).toHaveLength(3);
        expect(ops[0].updateOne.update).toEqual({ $set: { owner: newRep } });
        expect(ops[1].updateOne.update.$set).toEqual({ stage: "won", owner: oldRep, closedAt: later, nextStepOn: null });
        expect(ops[2].deleteOne.filter._id).toBe(gone._id);
    });

    it("ignores a duplicate from a board opened at the same moment, but not other errors", async () => {
        const write = records({ guests: [{ _id: oid() }] });
        write.mockRejectedValue(Object.assign(new Error("dup"), { code: 11000, writeErrors: [{ code: 11000 }] }));
        await expect(syncLeads(TODAY)).resolves.toBe(1);
        write.mockRejectedValue(Object.assign(new Error("down"), { code: 11000, writeErrors: [{ code: 11000 }, { code: 91 }] }));
        await expect(syncLeads(TODAY)).rejects.toThrow("down");
    });
});

it("reads the board a second time only when the sync changed something", async () => {
    const guests = vi.spyOn(Member, "find").mockReturnValue(query([]));
    vi.spyOn(Lead, "distinct").mockResolvedValue([]);
    vi.spyOn(Lead, "find").mockReturnValue(query([]));
    vi.spyOn(Lead, "bulkWrite").mockResolvedValue({});
    const counts = vi.spyOn(Lead, "aggregate").mockResolvedValue([{ _id: "new", total: 4, due: 3, overdue: 2 }, { _id: "won", total: 5, due: 5, overdue: 5 }]);
    const req = { query: {}, user: { id: String(oid()), role: "Owner" }, tenant: {} };
    const res = mockRes();
    await getBoard(req, res);
    expect(counts).toHaveBeenCalledTimes(1);
    expect(res.json.mock.calls[0][0].due).toEqual({ total: 3, overdue: 2, leads: [] });
    expect(res.json.mock.calls[0][0].columns.map((c) => c.total)).toEqual([4, 0, 0, 0, 5, 0]);
    guests.mockReturnValue(query([{ _id: oid() }]));
    await getBoard(req, mockRes());
    expect(counts).toHaveBeenCalledTimes(3);
});

it("splits follow-ups into due now and the next 7 days, for the rep's own leads", async () => {
    vi.spyOn(Member, "find").mockReturnValue(query([]));
    vi.spyOn(Lead, "distinct").mockResolvedValue([]);
    const find = vi.spyOn(Lead, "find").mockReturnValue(query([]));
    const count = vi.spyOn(Lead, "aggregate").mockResolvedValue([{ total: 8, due: 3, overdue: 2 }]);
    const rep = oid();
    const res = mockRes();
    await getFollowUps({ query: {}, user: { id: String(rep), role: "Sales" }, tenant: {} }, res);
    const data = res.json.mock.calls[0][0];
    expect(data).toMatchObject({ due: { total: 3, overdue: 2 }, upcoming: { total: 5 } });
    const wheres = find.mock.calls.map(([where]) => where).filter((where) => where.nextStepOn);
    expect(wheres.map((where) => where.nextStepOn)).toEqual([{ $lte: data.today }, { $gt: data.today, $lte: addLocalDays(data.today, 7) }]);
    expect([...wheres, count.mock.calls[0][0][0].$match].every((where) => String(where.owner) === String(rep))).toBe(true);
});

it("reminds each rep once in the morning and once in the afternoon, naming who is waiting", async () => {
    const [a, b, mona, omar] = [oid(), oid(), oid(), oid()];
    const due = vi.spyOn(Lead, "aggregate").mockResolvedValue([{ _id: a, count: 4, members: [omar, mona] }, { _id: b, count: 1, members: [mona] }]);
    vi.spyOn(Member, "find").mockReturnValue(query([{ _id: mona, name: "Mona" }, { _id: omar, name: "Omar" }]));
    const create = vi.spyOn(Notification, "create").mockResolvedValueOnce({}).mockRejectedValueOnce({ code: 11000 }).mockResolvedValue({});
    expect(await remindCurrentTenant(TODAY, 7)).toBe(0);
    expect(due).not.toHaveBeenCalled();
    expect(await remindCurrentTenant(TODAY, 8)).toBe(1);
    expect(create.mock.calls[0][0]).toMatchObject({ recipient: a, metadata: { count: 4, names: ["Omar", "Mona"], afternoon: false }, dedupeKey: "lead_followups:2026-12-17" });
    expect(await remindCurrentTenant(TODAY, 16)).toBe(2);
    expect(create.mock.calls[2][0]).toMatchObject({ metadata: { afternoon: true }, dedupeKey: "lead_followups:2026-12-17:pm" });
});

describe("lead rules", () => {
    it("needs a reason to lose a lead", () => {
        expect(updateLeadSchema.safeParse({ stage: "lost" }).success).toBe(false);
        expect(updateLeadSchema.safeParse({ stage: "lost", lostReason: "price" }).success).toBe(true);
        expect(updateLeadSchema.safeParse({}).success).toBe(false);
        expect(createLeadSchema.safeParse({ memberId: String(oid()), type: "renewal", nextStepOn: "2026-02-31" }).success).toBe(false);
    });

    function stubLead(fields = {}) {
        const rep = oid();
        const lead = new Lead({ member: oid(), type: "renewal", owner: rep, nextStepOn: "2020-01-01", ...fields });
        const doc = {
            stage: lead.stage, type: lead.type, createdAt: new Date("2026-01-01"), nextStepOn: lead.nextStepOn, activities: [],
            member: { _id: oid(), assignedSales: rep, phones: "0100" }, save: vi.fn(), populate: vi.fn(),
        };
        vi.spyOn(Lead, "findById").mockReturnValue(query(doc));
        return { doc, rep };
    }
    const req = (userId, role, body) => ({ params: { id: String(oid()) }, body, user: { id: String(userId), role }, tenant: {} });

    it("hides another rep's lead from a Sales rep", async () => {
        const { doc } = stubLead();
        const res = mockRes();
        await updateLead(req(oid(), "Sales", { stage: "contacted" }), res);
        expect(res.status).toHaveBeenCalledWith(404);
        expect(doc.save).not.toHaveBeenCalled();
    });

    it("keeps a lead closed by a sale won, but lets a mistaken Won be undone", async () => {
        const { doc, rep } = stubLead();
        await updateLead(req(rep, "Sales", { stage: "won" }), mockRes());
        const find = vi.spyOn(Member, "findById").mockReturnValue(query({ status: "active", subscriptions: [{ createdAt: new Date("2026-02-01") }] }));
        const res = mockRes();
        await updateLead(req(rep, "Sales", { stage: "contacted" }), res);
        expect(res.status).toHaveBeenCalledWith(409);
        expect(doc.stage).toBe("won");
        find.mockReturnValue(query({ status: "active", subscriptions: [] }));
        await updateLead(req(rep, "Sales", { stage: "contacted" }), mockRes());
        expect(doc.stage).toBe("contacted");
    });

    it("closes and reopens a lead with a next step only while open", async () => {
        vi.spyOn(Member, "findById").mockReturnValue(query({ status: "active", subscriptions: [] }));
        const { doc, rep } = stubLead();
        await updateLead(req(rep, "Sales", { stage: "lost", lostReason: "price" }), mockRes());
        expect(doc).toMatchObject({ stage: "lost", lostReason: "price", nextStepOn: null });
        expect(doc.closedAt).toBeInstanceOf(Date);
        await updateLead(req(rep, "Sales", { stage: "negotiating" }), mockRes());
        expect(doc).toMatchObject({ stage: "negotiating", lostReason: null, closedAt: null });
        expect(doc.nextStepOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        expect(doc.activities.map((a) => a.stage)).toEqual(["lost", "negotiating"]);
    });

    it("moves a new lead to Contacted on an answered call, and keeps a later date", async () => {
        const { doc, rep } = stubLead({ nextStepOn: "2999-01-01" });
        await addActivity(req(rep, "Sales", { kind: "call", outcome: "interested" }), mockRes());
        expect(doc).toMatchObject({ stage: "contacted", nextStepOn: "2999-01-01" });
    });

    it("keeps an unanswered lead New and pushes the due date forward", async () => {
        const { doc, rep } = stubLead();
        await addActivity(req(rep, "Sales", { kind: "call", outcome: "no_answer" }), mockRes());
        expect(doc.stage).toBe("new");
        expect(doc.nextStepOn > "2020-01-01").toBe(true);
    });

    it("refuses a lead for someone else's member, and a renewal for a guest", async () => {
        vi.spyOn(Member, "findById").mockReturnValue(query({ _id: oid(), status: "guest", assignedSales: oid() }));
        const create = vi.spyOn(Lead, "create");
        const res = mockRes();
        await createLead(req(oid(), "Sales", { memberId: String(oid()), type: "new_guest" }), res);
        expect(res.status).toHaveBeenLastCalledWith(403);
        await createLead(req(oid(), "Owner", { memberId: String(oid()), type: "renewal" }), res);
        expect(res.status).toHaveBeenLastCalledWith(400);
        expect(create).not.toHaveBeenCalled();
    });

    it("the model refuses an open lead without a date and a lost lead without a reason", async () => {
        await inGym(async () => {
            await expect(new Lead({ member: oid(), type: "renewal" }).validate()).rejects.toThrow("next-step date");
            await expect(new Lead({ member: oid(), type: "renewal", stage: "lost" }).validate()).rejects.toThrow("reason");
            await new Lead({ member: oid(), type: "renewal", stage: "won" }).validate();
        });
    });
});
