import { describe, it, expect, vi, afterEach } from "vitest";
import { createRequire } from "node:module";

// Same CommonJS instances the service uses, so spies and the fake FCM client reach it.
const require = createRequire(import.meta.url);
const Member = require("../models/Member");
const MemberDevice = require("../models/MemberDevice");
const MemberNews = require("../models/MemberNews");
const MemberPortalAccount = require("../models/MemberPortalAccount");
const AppNotification = require("../models/AppNotification");
const { _setMessagingForTests } = require("../services/push/fcm");
const { buildCustomMessages } = require("../services/push/memberPush");
const {
    DAILY_LIMIT,
    COOLDOWN_MINUTES,
    cooldownUntil,
    closeStaleSends,
    bucketsFor,
    audienceCounts,
    sendAppNotification,
} = require("../services/push/appNotifications");

const chain = (value) => {
    const q = { select: () => q, lean: () => q, sort: () => q, skip: () => q, limit: () => q, exec: async () => value };
    return q;
};

const MEMBERS = [
    { _id: "m-active", status: "active", isMember: true, memberId: 1 },
    { _id: "m-expired", status: "expired", isMember: true, memberId: 2 },
    { _id: "m-frozen", status: "frozen", isMember: true, memberId: 3 },
    { _id: "g-1", status: "guest", isMember: false, memberId: null },
    // Has an app login, but no phone gets pushes.
    { _id: "m-quiet", status: "active", isMember: true, memberId: 4 },
];
const DEVICES = [
    { _id: "m-active", devices: 2 },
    { _id: "m-expired", devices: 1 },
    { _id: "m-frozen", devices: 1 },
    { _id: "g-1", devices: 1 },
];

// The saved row, with every progress update applied ($set with dotted paths), as the tracker would read it.
let row;
let progress;
function applySet(target, fields) {
    for (const [path, value] of Object.entries(fields)) {
        const keys = path.split(".");
        let at = target;
        keys.slice(0, -1).forEach((k) => { at = at[k]; });
        at[keys[keys.length - 1]] = value;
    }
}

function stubGym({ sentToday = 0, latest = null } = {}) {
    row = null;
    progress = [];
    vi.spyOn(MemberDevice, "aggregate").mockReturnValue(chain(DEVICES));
    vi.spyOn(Member, "find").mockReturnValue(chain(MEMBERS));
    vi.spyOn(MemberPortalAccount, "find").mockReturnValue(chain(MEMBERS.map((m) => ({ member: m._id }))));
    vi.spyOn(MemberNews, "insertMany").mockImplementation(async (rows) => rows);
    vi.spyOn(AppNotification, "countDocuments").mockReturnValue(chain(sentToday));
    vi.spyOn(AppNotification, "findOne").mockReturnValue(chain(latest));
    vi.spyOn(AppNotification, "create").mockImplementation(async (doc) => {
        row = structuredClone({ _id: "n1", ...doc });
        return { ...row, stats: { ...row.stats } };
    });
    vi.spyOn(AppNotification, "updateOne").mockImplementation((filter, update) => {
        applySet(row, update.$set);
        progress.push({ ...row.stats, status: row.status });
        return chain({ acknowledged: true });
    });
}

/** Start a send, let the background part finish, and return what was saved first and the row at the end. */
async function sendAndFinish(args) {
    const { notification, done } = await sendAppNotification(args);
    await done;
    return { first: notification, final: row };
}

afterEach(() => {
    vi.restoreAllMocks();
    _setMessagingForTests(undefined);
});

describe("audiences", () => {
    it("puts each member in the right groups", () => {
        expect(bucketsFor(MEMBERS[0])).toEqual(["all", "members", "active"]);
        expect(bucketsFor(MEMBERS[1])).toEqual(["all", "members", "expired"]);
        expect(bucketsFor(MEMBERS[3])).toEqual(["all", "guests"]);
        // No member ID yet means guest, whatever the status says.
        expect(bucketsFor({ status: "active", isMember: true, memberId: null })).toEqual(["all", "guests"]);
    });

    it("counts people with an app login and the phones they have, per group", async () => {
        stubGym();
        const counts = await audienceCounts();
        expect(counts.all).toEqual({ members: 5, devices: 5 });
        expect(counts.members).toEqual({ members: 4, devices: 4 });
        expect(counts.active).toEqual({ members: 2, devices: 2 });
        expect(counts.guests).toEqual({ members: 1, devices: 1 });
    });
});

describe("custom messages", () => {
    const texts = { en: { title: "Ramadan hours", body: "Open 8pm to 2am." }, ar: { title: "مواعيد رمضان", body: "مفتوح من ٨ م إلى ٢ ص." } };

    it("sends the Arabic version to phones using the app in Arabic", () => {
        const [en, ar] = buildCustomMessages(texts, "home", [
            { fid: "f-en", locale: "en" },
            { fid: "f-ar", locale: "ar" },
        ]);
        expect(en.notification).toEqual(texts.en);
        expect(ar.notification).toEqual(texts.ar);
        expect(ar.data).toEqual({ kind: "custom", section: "home" });
    });

    it("sends English to everyone when there is no Arabic version", () => {
        const [m] = buildCustomMessages({ en: texts.en, ar: null }, "shop", [{ fid: "f-ar", locale: "ar" }]);
        expect(m.notification).toEqual(texts.en);
        expect(m.data.section).toBe("shop");
    });
});

describe("sending", () => {
    const user = { id: "u1", name: "Sara" };
    const en = { title: "New classes", body: "Yoga starts Monday at 7pm." };

    it("sends to the chosen group and records the result", async () => {
        stubGym();
        const sendEach = vi.fn(async (batch) => ({ responses: batch.map(() => ({ success: true })) }));
        _setMessagingForTests({ sendEach });
        vi.spyOn(MemberDevice, "find").mockReturnValue(chain([{ fid: "a1", locale: "en" }, { fid: "a2", locale: "ar" }]));

        const { first, final } = await sendAndFinish({ en, audience: "active", opens: "schedule", user });

        expect(MemberDevice.find).toHaveBeenCalledWith({ member: { $in: ["m-active", "m-quiet"] } });
        expect(sendEach.mock.calls[0][0]).toHaveLength(2);
        // Saved before any phone is sent to, so the tracker can show it right away.
        expect(first).toMatchObject({ status: "sending", stats: { members: 2, devices: 2, delivered: 0, failed: 0 } });
        expect(final).toMatchObject({
            audience: "active",
            opens: "schedule",
            status: "sent",
            stats: { members: 2, devices: 2, delivered: 2, failed: 0 },
            sentBy: "u1",
            sentByName: "Sara",
        });
        expect(final.finishedAt).toBeInstanceOf(Date);
    });

    it("refuses an empty title or a half-written Arabic version", async () => {
        stubGym();
        _setMessagingForTests({ sendEach: vi.fn() });
        await expect(sendAppNotification({ en: { title: "", body: "x" }, audience: "all", user }))
            .rejects.toMatchObject({ statusCode: 400 });
        await expect(sendAppNotification({ en, ar: { title: "عنوان", body: "" }, audience: "all", user }))
            .rejects.toMatchObject({ statusCode: 400 });
        await expect(sendAppNotification({ en: { title: "x".repeat(66), body: "y" }, audience: "all", user }))
            .rejects.toMatchObject({ statusCode: 400 });
    });

    it("stops at the daily limit", async () => {
        stubGym({ sentToday: DAILY_LIMIT });
        _setMessagingForTests({ sendEach: vi.fn() });
        await expect(sendAppNotification({ en, audience: "all", user })).rejects.toMatchObject({ statusCode: 429, code: "PUSH_DAILY_LIMIT" });
    });

    it("waits for the cooldown after the last send, then allows the next", async () => {
        const now = new Date("2026-12-11T10:00:00Z");
        const latest = { createdAt: new Date(now.getTime() - 3 * 60 * 1000) };
        stubGym({ latest });
        const sendEach = vi.fn(async (batch) => ({ responses: batch.map(() => ({ success: true })) }));
        _setMessagingForTests({ sendEach });
        vi.spyOn(MemberDevice, "find").mockReturnValue(chain([{ fid: "a1", locale: "en" }]));

        const error = await sendAppNotification({ en, audience: "all", user, now }).catch((e) => e);
        expect(error).toMatchObject({ statusCode: 429, code: "PUSH_COOLDOWN" });
        expect(error.retryAt).toEqual(new Date(latest.createdAt.getTime() + COOLDOWN_MINUTES * 60 * 1000));
        expect(error.message).toContain(`${COOLDOWN_MINUTES - 3} more minutes`);
        expect(sendEach).not.toHaveBeenCalled();

        const later = new Date(latest.createdAt.getTime() + COOLDOWN_MINUTES * 60 * 1000);
        expect(cooldownUntil(latest, later)).toBeNull();
        await expect(sendAndFinish({ en, audience: "all", user, now: later })).resolves.toBeTruthy();
    });

    it("says so when no one in the group has an app login", async () => {
        stubGym();
        _setMessagingForTests({ sendEach: vi.fn() });
        vi.spyOn(Member, "find").mockReturnValue(chain([MEMBERS[3]]));
        await expect(sendAppNotification({ en, audience: "expired", user })).rejects.toMatchObject({ code: "NO_RECIPIENTS" });
    });

    it("refuses to send when the server has no Firebase key", async () => {
        stubGym();
        _setMessagingForTests(null);
        await expect(sendAppNotification({ en, audience: "all", user })).rejects.toMatchObject({ statusCode: 503, code: "PUSH_NOT_CONFIGURED" });
    });

    it("keeps going and records a partial send when one Firebase batch fails", async () => {
        stubGym();
        const sendEach = vi.fn()
            .mockResolvedValueOnce({ responses: Array.from({ length: 500 }, () => ({ success: true })) })
            .mockRejectedValueOnce(new Error("socket hang up"));
        _setMessagingForTests({ sendEach });
        const phones = Array.from({ length: 600 }, (_, i) => ({ fid: `f${i}`, locale: "en" }));
        vi.spyOn(MemberDevice, "find").mockReturnValue(chain(phones));

        const { final } = await sendAndFinish({ en, audience: "all", user });

        expect(sendEach).toHaveBeenCalledTimes(2);
        expect(final.status).toBe("partial");
        expect(final.stats).toMatchObject({ devices: 600, delivered: 500, failed: 100 });
        // The tracker sees the numbers grow batch by batch while it is still sending.
        expect(progress.filter((p) => p.status === "sending").map((p) => [p.delivered, p.failed]))
            .toEqual([[0, 0], [500, 0], [500, 100]]);
    });

    it("marks a send where some phones failed as partial", async () => {
        stubGym();
        _setMessagingForTests({
            sendEach: vi.fn(async (batch) => ({
                responses: batch.map((m, i) => (i === 0 ? { success: true } : { success: false, error: { code: "messaging/internal-error" } })),
            })),
        });
        vi.spyOn(MemberDevice, "find").mockReturnValue(chain([{ fid: "a1", locale: "en" }, { fid: "a2", locale: "en" }]));
        const { final } = await sendAndFinish({ en, audience: "all", user });
        expect(final.status).toBe("partial");
        expect(final.stats).toMatchObject({ delivered: 1, failed: 1 });
    });

    it("marks the send failed when sending breaks before any phone", async () => {
        stubGym();
        _setMessagingForTests({ sendEach: vi.fn() });
        vi.spyOn(MemberDevice, "find").mockImplementation(() => { throw new Error("db down"); });
        const { final } = await sendAndFinish({ en, audience: "all", user });
        expect(final.status).toBe("failed");
    });
});

describe("sends cut off by a restart", () => {
    it("closes sends stuck in sending for over 15 minutes, as partial or failed", async () => {
        const now = new Date("2026-12-11T10:00:00Z");
        const updateMany = vi.spyOn(AppNotification, "updateMany").mockReturnValue(chain({ modifiedCount: 1 }));
        await closeStaleSends(now);
        const [filter, pipeline, options] = updateMany.mock.calls[0];
        expect(filter).toEqual({ status: "sending", updatedAt: { $lt: new Date("2026-12-11T09:45:00Z") } });
        expect(pipeline[0].$set.status.$cond[1]).toBe("partial");
        // Mongoose refuses pipeline updates without this option.
        expect(options).toEqual({ updatePipeline: true });
    });
});
