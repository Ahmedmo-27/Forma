import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import mongoose from "mongoose";

const AccessCard = require("../models/AccessCard");
const CardEntry = require("../models/CardEntry");
const Location = require("../models/Location");
const Member = require("../models/Member");
const SlotBooking = require("../models/SlotBooking");
const SessionSlot = require("../models/SessionSlot");
const AuditLog = require("../models/AuditLog");
const memberController = require("../controllers/memberController");
const classCheckInController = require("../controllers/classCheckInController");
const tenantTypeBehavior = require("../utils/tenantTypeBehavior");
const memberPush = require("../services/push/memberPush");
const svc = require("../services/accessCards/cardCheckIn");
const Tenant = require("../models/Tenant");
const { updateCheckInMode, updateDefaultCheckInMode } = require("../controllers/locationController");
const { authorizeRoles } = require("../middleware/authMiddleware");
const { qrCheckInBlocked } = require("../utils/checkInMode");
const { runWithTenant } = require("../context/tenantContext");
const tenantPlugin = require("../plugins/tenantPlugin");
const { readSource } = require("./roles/helpers");

const oid = () => new mongoose.Types.ObjectId();
const DAY = 86400000;

/** A chainable, awaitable query stand-in. */
function q(result) {
    const chain = {};
    for (const m of ["select", "populate", "sort", "limit", "lean", "exec"]) chain[m] = vi.fn(() => chain);
    chain.then = (resolve, reject) => Promise.resolve(result).then(resolve, reject);
    return chain;
}

function mockRes() {
    return {
        statusCode: 200,
        body: null,
        status(code) { this.statusCode = code; return this; },
        json(data) { this.body = data; return this; },
    };
}

const tenantId = oid().toString();
const run = (fn) => runWithTenant({ tenantId }, fn);
const deskUser = { id: oid().toString(), role: "Receptionist", tenantId };

function gymSub(overrides = {}) {
    const now = Date.now();
    return {
        _id: oid(),
        startDate: new Date(now - 5 * DAY),
        endDate: new Date(now + 25 * DAY),
        subscriptionStatus: "active",
        packageSnapshot: { name: "Monthly", activityType: "gym", includesOpenGym: true, accessType: "unlimited" },
        ...overrides,
    };
}

function memberDoc(overrides = {}) {
    return {
        _id: oid(),
        name: "Mona",
        systemId: 101,
        memberId: 55,
        isMember: true,
        status: "active",
        subscriptions: [],
        PT_sessions: 0,
        used_PT_sessions: 0,
        ...overrides,
    };
}

// The gym default check-in mode; tests change it to see branches follow it.
let gymDefaultMode = "QR";
beforeEach(() => {
    gymDefaultMode = "QR";
    vi.spyOn(Tenant, "findById").mockImplementation(() => q({ _id: tenantId, settings: { defaultCheckInMode: gymDefaultMode } }));
});

afterEach(() => {
    vi.restoreAllMocks();
});

// ─── Check-in mode: who may change it ─────────────────────────────────────────

describe("branch check-in mode", () => {
    it("new branches follow the gym default, which starts at QR", () => {
        const loc = new Location({ name: "Main", locationId: "LOC-001" });
        expect(loc.checkInMode).toBeNull();
        expect(Location.schema.path("checkInMode").enumValues).toEqual(["QR", "ACCESS_CARD", null]);
        const gym = new Tenant({ name: "Gym", slug: "gym" });
        expect(gym.settings.defaultCheckInMode).toBe("QR");
    });

    it("a branch with no pick follows the gym default; its own pick wins", () => {
        const { effectiveCheckInMode } = require("../utils/checkInMode");
        expect(effectiveCheckInMode({ checkInMode: null }, "ACCESS_CARD")).toBe("ACCESS_CARD");
        expect(effectiveCheckInMode({ checkInMode: null }, "QR")).toBe("QR");
        expect(effectiveCheckInMode({ checkInMode: "QR" }, "ACCESS_CARD")).toBe("QR");
        expect(effectiveCheckInMode({ checkInMode: "ACCESS_CARD" }, "QR")).toBe("ACCESS_CARD");
        expect(effectiveCheckInMode({}, undefined)).toBe("QR");
    });

    it("declares the default route before /:id so it is not read as a branch id", () => {
        const src = readSource("routes", "locationRoutes.js");
        expect(src).toMatch(/"\/checkin-mode\/default",\s*authorizeRoles\("Owner", "General Manager"\)/);
        expect(src.indexOf('"/checkin-mode/default"')).toBeLessThan(src.indexOf('"/:id/checkin-mode"'));
    });

    it("routes the mode change through an Owner / General Manager role gate", () => {
        const src = readSource("routes", "locationRoutes.js");
        expect(src).toMatch(/"\/:id\/checkin-mode",\s*authorizeRoles\("Owner", "General Manager"\)/);
    });

    it.each(["Owner", "General Manager"])("lets %s through the route gate", (role) => {
        const next = vi.fn();
        authorizeRoles("Owner", "General Manager")({ user: { role } }, mockRes(), next);
        expect(next).toHaveBeenCalled();
    });

    it.each(["Receptionist", "Coach", "Head Coach", "Sales", "Accountant"])("refuses %s at the route gate", (role) => {
        const next = vi.fn();
        const res = mockRes();
        authorizeRoles("Owner", "General Manager")({ user: { role } }, res, next);
        expect(next).not.toHaveBeenCalled();
        expect(res.statusCode).toBe(403);
    });

    function modeReq(role, body) {
        return { user: { id: oid().toString(), role, tenantId, featureAccess: { grants: [], revokes: [] } }, tenant: {}, params: { id: String(oid()) }, body };
    }

    it.each(["Owner", "General Manager"])("%s can switch a branch to access cards", async (role) => {
        const doc = { _id: oid(), name: "Main", locationId: "LOC-001", checkInMode: "QR", save: vi.fn().mockResolvedValue() };
        vi.spyOn(Location, "findById").mockResolvedValue(doc);
        vi.spyOn(AuditLog, "create").mockResolvedValue({});
        const res = mockRes();
        await run(() => updateCheckInMode(modeReq(role, { checkInMode: "ACCESS_CARD" }), res));
        expect(res.statusCode).toBe(200);
        expect(doc.save).toHaveBeenCalled();
        expect(res.body.location.checkInMode).toBe("ACCESS_CARD");
    });

    it.each(["Receptionist", "Coach"])("the controller refuses %s too", async (role) => {
        const spy = vi.spyOn(Location, "findById");
        const res = mockRes();
        await run(() => updateCheckInMode(modeReq(role, { checkInMode: "ACCESS_CARD" }), res));
        expect(res.statusCode).toBe(403);
        expect(spy).not.toHaveBeenCalled();
    });

    it("DEFAULT clears a branch's own pick so it follows the gym default", async () => {
        gymDefaultMode = "ACCESS_CARD";
        const doc = { _id: oid(), name: "Main", locationId: "LOC-001", checkInMode: "QR", save: vi.fn().mockResolvedValue() };
        vi.spyOn(Location, "findById").mockResolvedValue(doc);
        vi.spyOn(AuditLog, "create").mockResolvedValue({});
        const res = mockRes();
        await run(() => updateCheckInMode(modeReq("Owner", { checkInMode: "DEFAULT" }), res));
        expect(res.statusCode).toBe(200);
        expect(doc.checkInMode).toBeNull();
        expect(res.body.location).toMatchObject({
            checkInMode: "ACCESS_CARD", checkInModeOverride: null, checkInModeSource: "DEFAULT", defaultCheckInMode: "ACCESS_CARD",
        });
    });

    it("Owner sets the gym default and branches without a pick follow it", async () => {
        const gym = { _id: tenantId, settings: { defaultCheckInMode: "QR" }, markModified: vi.fn(), save: vi.fn().mockResolvedValue() };
        Tenant.findById.mockImplementation(() => gym);
        vi.spyOn(AuditLog, "create").mockResolvedValue({});
        vi.spyOn(Location, "find").mockReturnValue(q([
            { _id: oid(), name: "A", locationId: "LOC-001", checkInMode: null },
            { _id: oid(), name: "B", locationId: "LOC-002", checkInMode: "QR" },
        ]));
        const res = mockRes();
        await run(() => updateDefaultCheckInMode(modeReq("Owner", { defaultCheckInMode: "ACCESS_CARD" }), res));
        expect(res.statusCode).toBe(200);
        expect(gym.settings.defaultCheckInMode).toBe("ACCESS_CARD");
        expect(gym.save).toHaveBeenCalled();
        expect(res.body.locations.map((l) => l.checkInMode)).toEqual(["ACCESS_CARD", "QR"]);
    });

    it("refuses the gym default for a General Manager limited to some branches, and bad values", async () => {
        const res = mockRes();
        const req = modeReq("General Manager", { defaultCheckInMode: "ACCESS_CARD" });
        req.user.allowedLocationIds = [String(oid())];
        await run(() => updateDefaultCheckInMode(req, res));
        expect(res.statusCode).toBe(403);
        const bad = mockRes();
        await run(() => updateDefaultCheckInMode(modeReq("Owner", { defaultCheckInMode: "FACE_ID" }), bad));
        expect(bad.statusCode).toBe(400);
        const desk = mockRes();
        await run(() => updateDefaultCheckInMode(modeReq("Receptionist", { defaultCheckInMode: "QR" }), desk));
        expect(desk.statusCode).toBe(403);
    });

    it("refuses QR scans at a branch that follows an access-card gym default", async () => {
        gymDefaultMode = "ACCESS_CARD";
        const locationId = oid();
        vi.spyOn(Location, "findById").mockReturnValue(q({ _id: locationId, tenantId, checkInMode: null }));
        await expect(qrCheckInBlocked({ checkInSource: "qr", body: {} }, { locationId }))
            .resolves.toMatchObject({ code: "CHECKIN_MODE_ACCESS_CARD" });
    });

    it("rejects an unknown mode", async () => {
        const res = mockRes();
        await run(() => updateCheckInMode(modeReq("Owner", { checkInMode: "FACE_ID" }), res));
        expect(res.statusCode).toBe(400);
        expect(res.body.code).toBe("INVALID_CHECKIN_MODE");
    });

    it("refuses a QR scan at an access-card branch but lets staff override, PT and card taps through", async () => {
        const locationId = oid();
        vi.spyOn(Location, "findById").mockReturnValue(q({ _id: locationId, checkInMode: "ACCESS_CARD" }));
        const scan = { checkInSource: "qr", body: {} };
        await expect(qrCheckInBlocked(scan, { locationId })).resolves.toMatchObject({ code: "CHECKIN_MODE_ACCESS_CARD" });
        await expect(qrCheckInBlocked({ checkInSource: "qr", body: { override: true } }, { locationId })).resolves.toBeNull();
        await expect(qrCheckInBlocked(scan, { locationId, type: "pt" })).resolves.toBeNull();
        await expect(qrCheckInBlocked({ ...scan, cardCheckIn: true }, { locationId })).resolves.toBeNull();
        // A desk lookup (not a QR scan) is staff-initiated and passes.
        await expect(qrCheckInBlocked({ body: {} }, { locationId })).resolves.toBeNull();
    });

    it("lets QR scans through at QR branches", async () => {
        const locationId = oid();
        vi.spyOn(Location, "findById").mockReturnValue(q({ _id: locationId, checkInMode: "QR" }));
        await expect(qrCheckInBlocked({ checkInSource: "qr", body: {} }, { locationId })).resolves.toBeNull();
    });
});

// ─── Cards ────────────────────────────────────────────────────────────────────

describe("access cards", () => {
    it("allows at most one active card per member per gym, and unique codes per gym", () => {
        const indexes = AccessCard.schema.indexes();
        const active = indexes.find(([keys, opts]) => keys.memberId === 1 && opts.unique);
        expect(active[0]).toEqual({ tenantId: 1, memberId: 1 });
        expect(active[1].partialFilterExpression).toEqual({ status: "ACTIVE" });
        const code = indexes.find(([keys, opts]) => keys.code === 1 && opts.unique);
        expect(code[0]).toEqual({ tenantId: 1, code: 1 });
    });

    it("normalizes reader codes", () => {
        expect(AccessCard.normalizeCardCode("  04 a3 1b ff ")).toBe("04A31BFF");
    });

    it("refuses a second active card unless the old one is replaced", async () => {
        const member = memberDoc();
        const current = { _id: oid(), memberId: member._id, code: "OLD1", status: "ACTIVE", save: vi.fn().mockResolvedValue() };
        vi.spyOn(Member, "findById").mockReturnValue(q(member));
        vi.spyOn(AuditLog, "create").mockResolvedValue({});
        const findOne = vi.spyOn(AccessCard, "findOne").mockImplementation((filter) =>
            (filter.code ? q(null) : Promise.resolve(current)));
        const create = vi.spyOn(AccessCard, "create").mockImplementation(async (doc) => ({ _id: oid(), ...doc }));

        await run(async () => {
            await expect(svc.issueCard({ memberId: member._id, code: "NEW1", user: deskUser }))
                .rejects.toMatchObject({ statusCode: 409, code: "MEMBER_HAS_ACTIVE_CARD" });
            expect(create).not.toHaveBeenCalled();

            const card = await svc.issueCard({ memberId: member._id, code: "new1", replace: true, user: deskUser });
            expect(current.status).toBe("REVOKED");
            expect(current.save).toHaveBeenCalled();
            expect(card).toMatchObject({ code: "NEW1", status: "ACTIVE" });
        });
        expect(findOne).toHaveBeenCalled();
    });

    it("refuses a code that already belongs to a card", async () => {
        vi.spyOn(Member, "findById").mockReturnValue(q(memberDoc()));
        vi.spyOn(AccessCard, "findOne").mockReturnValue(q({ _id: oid(), status: "ACTIVE" }));
        await run(() => expect(svc.issueCard({ memberId: oid(), code: "TAKEN1", user: deskUser }))
            .rejects.toMatchObject({ code: "CARD_CODE_TAKEN" }));
    });

    it("revokes an active card", async () => {
        const card = { _id: oid(), memberId: oid(), code: "C1", status: "ACTIVE", save: vi.fn().mockResolvedValue() };
        vi.spyOn(AccessCard, "findOne").mockResolvedValue(card);
        vi.spyOn(AuditLog, "create").mockResolvedValue({});
        const out = await run(() => svc.revokeCard({ memberId: card.memberId, cardId: card._id, reason: "Lost", user: deskUser }));
        expect(out.status).toBe("REVOKED");
        expect(card.revokeReason).toBe("Lost");
    });
});

// ─── Taps ─────────────────────────────────────────────────────────────────────

describe("card tap check-in", () => {
    const locationId = oid();
    let created;
    let saved;
    let notify;

    function setupTap({ member, card, mode = "ACCESS_CARD", recent = null, bookings = [], slots = [] }) {
        vi.spyOn(Location, "findById").mockReturnValue(q({ _id: locationId, name: "Main", checkInMode: mode }));
        vi.spyOn(CardEntry, "updateMany").mockResolvedValue({ modifiedCount: 0 });
        vi.spyOn(AccessCard, "findOne").mockReturnValue(q(card));
        vi.spyOn(CardEntry, "findOne").mockReturnValue(q(recent));
        vi.spyOn(Member, "findById").mockReturnValue(q(member));
        vi.spyOn(SlotBooking, "find").mockReturnValue(q(bookings));
        vi.spyOn(SessionSlot, "find").mockReturnValue(q(slots));
        vi.spyOn(tenantTypeBehavior, "tenantAllowsSessions").mockResolvedValue(true);
        created = vi.spyOn(CardEntry, "create").mockImplementation(async (doc) => ({ _id: oid(), ...doc }));
        saved = vi.spyOn(CardEntry.prototype, "save").mockImplementation(async function save() { return this; });
        notify = vi.spyOn(memberPush, "notifyMember").mockResolvedValue({ sent: 1 });
    }

    const activeCard = (member) => ({ _id: oid(), code: "CARD1", memberId: member._id, status: "ACTIVE" });
    const tap = (extra = {}) => run(() => svc.tapCard({ code: "card1", locationId, user: deskUser, tenant: {}, planFeatures: ["pt_tracking"], ...extra }));

    it("refuses taps at a branch that uses QR", async () => {
        const member = memberDoc();
        setupTap({ member, card: activeCard(member), mode: "QR" });
        await expect(tap()).rejects.toMatchObject({ code: "CHECKIN_MODE_NOT_ACCESS_CARD" });
    });

    it("logs an unknown card as FAILED", async () => {
        setupTap({ member: null, card: null });
        const out = await tap();
        expect(out.outcome).toBe("FAILED");
        expect(created.mock.calls[0][0]).toMatchObject({ status: "FAILED", errorCode: "CARD_UNKNOWN", code: "CARD1" });
    });

    it("0 options: FAILED with the reason, nothing checked in", async () => {
        const member = memberDoc();
        setupTap({ member, card: activeCard(member) });
        const gym = vi.spyOn(memberController, "checkInMember");
        const out = await tap();
        expect(out.outcome).toBe("FAILED");
        expect(created.mock.calls[0][0]).toMatchObject({ status: "FAILED", errorCode: "NO_CHECKIN_OPTIONS", memberId: member._id });
        expect(gym).not.toHaveBeenCalled();
    });

    it("1 option: checks in automatically through the desk check-in", async () => {
        const member = memberDoc({ subscriptions: [gymSub()] });
        setupTap({ member, card: activeCard(member) });
        const gym = vi.spyOn(memberController, "checkInMember").mockImplementation(async (req, res) =>
            res.status(201).json({ message: "Check-in recorded" }));
        const out = await tap();
        expect(out.outcome).toBe("RECORDED");
        expect(out.entry).toMatchObject({ status: "RECORDED", resolvedBy: "AUTO", chosenKey: "OPEN_GYM" });
        const req = gym.mock.calls[0][0];
        expect(req.cardCheckIn).toBe(true);
        expect(req.body).toEqual({ type: "gym", locationId: String(locationId) });
        expect(req.params.memberId).toBe(String(member._id));
        expect(saved).toHaveBeenCalled();
        expect(notify).not.toHaveBeenCalled();
    });

    it("1 option refused by the check-in rules: FAILED with the check-in's reason", async () => {
        const member = memberDoc({ subscriptions: [gymSub()] });
        setupTap({ member, card: activeCard(member) });
        vi.spyOn(memberController, "checkInMember").mockImplementation(async (req, res) =>
            res.status(403).json({ code: "CHECKIN_MEMBER_SUSPENDED", message: "Suspended" }));
        const out = await tap();
        expect(out.entry).toMatchObject({ status: "FAILED", errorCode: "CHECKIN_MEMBER_SUSPENDED" });
    });

    it("2+ options: waits for the member's choice and pushes to their phone", async () => {
        const member = memberDoc({
            subscriptions: [gymSub()],
            couch_subscription_status: "active",
            PT_sessions: 10,
            used_PT_sessions: 2,
        });
        const slotId = oid();
        const now = new Date();
        setupTap({
            member,
            card: activeCard(member),
            bookings: [{ slotId, sessionName: "Hyrox", startAt: new Date(now.getTime() + 10 * 60000), endAt: new Date(now.getTime() + 70 * 60000) }],
            slots: [{ _id: slotId, status: "scheduled", attendees: [] }],
        });
        const gym = vi.spyOn(memberController, "checkInMember");
        const out = await tap({ now });
        expect(out.outcome).toBe("AWAITING_CHOICE");
        expect(out.entry.options.map((o) => o.key)).toEqual([`CLASS:${slotId}`, "OPEN_GYM", "PT"]);
        expect(out.entry.expiresAt.getTime()).toBe(now.getTime() + svc.CHOICE_WINDOW_MS);
        expect(gym).not.toHaveBeenCalled();
        expect(notify).toHaveBeenCalledWith(member._id, "checkin_choice", expect.objectContaining({ entryId: out.entry._id }));
    });

    it("skips a booked class the member is already checked into", async () => {
        const member = memberDoc({ subscriptions: [gymSub()] });
        const slotId = oid();
        const now = new Date();
        setupTap({
            member,
            card: activeCard(member),
            bookings: [{ slotId, sessionName: "Hyrox", startAt: now, endAt: new Date(now.getTime() + 3600000) }],
            slots: [{ _id: slotId, status: "scheduled", attendees: [{ memberId: member._id }] }],
        });
        vi.spyOn(memberController, "checkInMember").mockImplementation(async (req, res) => res.status(201).json({}));
        const out = await tap({ now });
        expect(out.entry.options.map((o) => o.key)).toEqual(["OPEN_GYM"]);
    });

    it("returns the earlier tap for a repeat tap inside the dedupe window", async () => {
        const member = memberDoc({ subscriptions: [gymSub()] });
        const earlier = { _id: oid(), status: "RECORDED", locationId, memberId: member._id, options: [] };
        setupTap({ member, card: activeCard(member), recent: earlier });
        const gym = vi.spyOn(memberController, "checkInMember");
        const out = await tap();
        expect(out.deduped).toBe(true);
        expect(out.entry).toBe(earlier);
        expect(gym).not.toHaveBeenCalled();
        expect(created).not.toHaveBeenCalled();
    });
});

// ─── Resolving a choice ───────────────────────────────────────────────────────

describe("resolving a card tap", () => {
    const locationId = oid();
    const memberId = oid();
    const slotId = oid();
    const options = [
        { key: `CLASS:${slotId}`, type: "CLASS", slotId, title: "Hyrox" },
        { key: "OPEN_GYM", type: "OPEN_GYM", activityType: "gym", title: "Monthly" },
        { key: "PT", type: "PT", title: "PT session" },
    ];

    function openEntry(status = "AWAITING_CHOICE") {
        return {
            _id: oid(),
            memberId,
            locationId,
            tappedBy: oid(),
            status,
            options,
            expiresAt: new Date(Date.now() + 60000),
        };
    }

    function setup(entry, { claimed = true } = {}) {
        vi.spyOn(CardEntry, "updateMany").mockResolvedValue({ modifiedCount: 0 });
        const findOne = vi.spyOn(CardEntry, "findOne").mockReturnValue(q(entry));
        const doc = new CardEntry({ ...entry, resolving: true });
        vi.spyOn(doc, "save").mockResolvedValue(doc);
        vi.spyOn(CardEntry, "findOneAndUpdate").mockResolvedValue(claimed ? doc : null);
        vi.spyOn(Member, "findById").mockReturnValue(q(memberDoc({ _id: memberId })));
        return { findOne, doc };
    }

    it("the member picks PT from the app", async () => {
        const entry = openEntry();
        const { findOne } = setup(entry);
        const pt = vi.spyOn(memberController, "checkInMember").mockImplementation(async (req, res) =>
            res.status(201).json({ message: "PT session recorded" }));
        const out = await run(() => svc.resolveEntry({ entryId: entry._id, key: "PT", by: "MEMBER", memberId: String(memberId), tenant: { _id: tenantId } }));
        expect(out.ok).toBe(true);
        expect(out.entry).toMatchObject({ status: "RECORDED", resolvedBy: "MEMBER", chosenKey: "PT", resolving: false });
        expect(findOne.mock.calls[0][0]).toMatchObject({ _id: entry._id, memberId: String(memberId) });
        expect(pt.mock.calls[0][0].body.type).toBe("pt");
        // Recorded on the member's behalf under the desk account that took the tap.
        expect(pt.mock.calls[0][0].user.id).toBe(String(entry.tappedBy));
    });

    it("the member cannot answer once the choice timed out", async () => {
        const entry = openEntry("UNANSWERED");
        setup(entry);
        await run(() => expect(svc.resolveEntry({ entryId: entry._id, key: "PT", by: "MEMBER", memberId: String(memberId), tenant: {} }))
            .rejects.toMatchObject({ statusCode: 409, code: "ENTRY_NOT_OPEN" }));
    });

    it("the desk resolves an unanswered tap into the booked class", async () => {
        const entry = openEntry("UNANSWERED");
        setup(entry);
        const cls = vi.spyOn(classCheckInController, "checkInToSlot").mockImplementation(async (req, res) =>
            res.status(201).json({ message: "Checked into class" }));
        const staff = { id: oid().toString(), role: "Receptionist", tenantId };
        const out = await run(() => svc.resolveEntry({
            entryId: entry._id, key: `CLASS:${slotId}`, by: "STAFF", user: staff, tenant: {}, canAccessLocation: () => true,
        }));
        expect(out.entry).toMatchObject({ status: "RECORDED", resolvedBy: "STAFF" });
        expect(String(out.entry.resolvedByUser)).toBe(staff.id);
        expect(cls.mock.calls[0][0].params.id).toBe(String(slotId));
        expect(cls.mock.calls[0][0].body.member).toBe(String(memberId));
    });

    it("the desk cannot resolve a tap at a branch it has no access to", async () => {
        const entry = openEntry();
        setup(entry);
        await run(() => expect(svc.resolveEntry({
            entryId: entry._id, key: "PT", by: "STAFF", user: deskUser, tenant: {}, canAccessLocation: () => false,
        })).rejects.toMatchObject({ statusCode: 403 }));
    });

    it("refuses an option that was not offered", async () => {
        const entry = openEntry();
        setup(entry);
        await run(() => expect(svc.resolveEntry({ entryId: entry._id, key: "OPEN_GYM:crossfit", by: "MEMBER", memberId: String(memberId), tenant: {} }))
            .rejects.toMatchObject({ statusCode: 400, code: "INVALID_CHOICE" }));
    });

    it("only one answer wins when the phone and the desk answer together", async () => {
        const entry = openEntry();
        setup(entry, { claimed: false });
        const gym = vi.spyOn(memberController, "checkInMember");
        await run(() => expect(svc.resolveEntry({ entryId: entry._id, key: "PT", by: "MEMBER", memberId: String(memberId), tenant: {} }))
            .rejects.toMatchObject({ statusCode: 409 }));
        expect(gym).not.toHaveBeenCalled();
    });

    it("records a refused check-in as FAILED", async () => {
        const entry = openEntry();
        setup(entry);
        vi.spyOn(memberController, "checkInMember").mockImplementation(async (req, res) =>
            res.status(400).json({ code: "PACKAGE_EXPIRED", message: "Expired" }));
        const out = await run(() => svc.resolveEntry({ entryId: entry._id, key: "OPEN_GYM", by: "MEMBER", memberId: String(memberId), tenant: {} }));
        expect(out.ok).toBe(false);
        expect(out.entry).toMatchObject({ status: "FAILED", errorCode: "PACKAGE_EXPIRED" });
    });

    it("the desk dismisses an open tap", async () => {
        const entry = openEntry();
        vi.spyOn(CardEntry, "updateMany").mockResolvedValue({ modifiedCount: 0 });
        vi.spyOn(CardEntry, "findById").mockResolvedValue(new CardEntry(entry));
        const update = vi.spyOn(CardEntry, "findOneAndUpdate").mockResolvedValue(new CardEntry({ ...entry, status: "CANCELLED" }));
        vi.spyOn(Member, "findById").mockReturnValue(q(null));
        const out = await run(() => svc.cancelEntry({ entryId: entry._id, user: deskUser }));
        expect(out.entry.status).toBe("CANCELLED");
        expect(update.mock.calls[0][1].$set).toMatchObject({ status: "CANCELLED", resolvedBy: "STAFF" });
    });

    it("expires waiting choices into UNANSWERED", async () => {
        const now = new Date();
        const update = vi.spyOn(CardEntry, "updateMany").mockResolvedValue({ modifiedCount: 2 });
        await run(() => svc.expireStaleEntries(now));
        expect(update.mock.calls[0][0]).toMatchObject({ status: "AWAITING_CHOICE", expiresAt: { $lte: now } });
        expect(update.mock.calls[0][1]).toEqual({ $set: { status: "UNANSWERED" } });
    });
});

// ─── Tenant isolation ─────────────────────────────────────────────────────────

describe("access card tenant isolation", () => {
    const models = { AccessCard, CardEntry };

    it("stamps and requires tenantId on cards and card entries", () => {
        for (const [name, model] of Object.entries(models)) {
            const path = model.schema.path("tenantId");
            expect(path, name).toBeTruthy();
            expect(path.isRequired, name).toBe(true);
        }
    });

    it("scopes every card query by the active gym", () => {
        for (const [name, model] of Object.entries(models)) {
            const hook = model.schema.s.hooks._pres.get("find")?.[0]?.fn;
            expect(hook, name).toBeTruthy();
            const tenantA = oid().toString();
            const query = { where: vi.fn() };
            runWithTenant({ tenantId: tenantA }, () => hook.call(query));
            expect(query.where).toHaveBeenCalledWith({ tenantId: new mongoose.Types.ObjectId(tenantA) });
            expect(() => hook.call({ where: vi.fn() }), name).toThrow(/TenantContextMissingError/);
        }
    });

    it("refuses a card written under one gym that names another", async () => {
        const tenantA = oid().toString();
        const tenantB = oid().toString();
        await runWithTenant({ tenantId: tenantA }, async () => {
            const card = new AccessCard({ code: "X1", memberId: oid(), tenantId: tenantB });
            await expect(card.validate()).rejects.toThrow(/TenantIsolationViolationError/);
            const entry = new CardEntry({ locationId: oid(), status: "FAILED", tenantId: tenantB });
            await expect(entry.validate()).rejects.toThrow(/TenantIsolationViolationError/);
        });
    });

    it("keeps card codes unique per gym, so the same card number can exist at two gyms", () => {
        const code = AccessCard.schema.indexes().find(([keys, opts]) => keys.code === 1 && opts.unique);
        expect(Object.keys(code[0])[0]).toBe("tenantId");
        expect(tenantPlugin).toBeTypeOf("function");
    });
});
