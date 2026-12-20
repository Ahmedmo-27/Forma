import { describe, it, expect, vi, afterEach } from "vitest";
import { createRequire } from "node:module";

// Same CommonJS instances the service uses, so spies reach it.
const require = createRequire(import.meta.url);
const MemberNews = require("../models/MemberNews");
const MemberPortalAccount = require("../models/MemberPortalAccount");
const MemberOrder = require("../models/MemberOrder");
const MemberDevice = require("../models/MemberDevice");
const { _setMessagingForTests } = require("../services/push/fcm");
const { notifyMember, notifyMembers, sendCustomToMembers } = require("../services/push/memberPush");
const { badges } = require("../services/push/memberNews");
const { getNews, readNews, readAllNews, getBadges } = require("../controllers/memberNewsController");

const ME = "64b000000000000000000a01";
const OTHER = "64b000000000000000000a02";
const NEWS = "64b000000000000000000d01";

const chain = (value) => {
    const q = { select: () => q, lean: () => q, sort: () => q, limit: (n) => { q.n = n; return q; }, exec: async () => (typeof value === "function" ? value(q) : value) };
    return q;
};

/** Members with an app login; returns the rows saved to News. */
function stubNews(withLogin = [ME]) {
    const saved = [];
    vi.spyOn(MemberPortalAccount, "find").mockReturnValue(chain(withLogin.map((member) => ({ member }))));
    vi.spyOn(MemberNews, "insertMany").mockImplementation(async (rows) => { saved.push(...rows); return rows; });
    return saved;
}

function phones(devices) {
    const sendEach = vi.fn(async (batch) => ({ responses: batch.map(() => ({ success: true })) }));
    _setMessagingForTests({ sendEach });
    vi.spyOn(MemberDevice, "find").mockReturnValue(chain(devices));
    return () => sendEach.mock.calls.flatMap(([batch]) => batch);
}

const res = () => {
    const r = { status: vi.fn(() => r), json: vi.fn(() => r) };
    return r;
};
const req = (extra = {}) => ({ memberAuth: { memberId: ME }, query: {}, params: {}, body: {}, ...extra });

afterEach(() => {
    vi.restoreAllMocks();
    _setMessagingForTests(undefined);
});

describe("keeping notifications", () => {
    it("keeps one in both languages with its link, even when push is off", async () => {
        _setMessagingForTests(null);
        const saved = stubNews();
        await notifyMember(ME, "package_active", { item: "Gold", orderId: "o1", orderNo: "AO-1" });
        expect(saved).toHaveLength(1);
        expect(saved[0]).toMatchObject({
            member: ME,
            kind: "package_active",
            section: "packages",
            link: { orderId: "o1" },
            en: { title: "Your package is active", body: "Gold has been added to your account." },
            ar: { title: "باقتك مفعّلة" },
        });
        expect(MemberPortalAccount.find).toHaveBeenCalledWith({ member: { $in: [ME] }, disabled: { $ne: true } });
    });

    it("puts each member's own news id on their phones' messages, and none without a login", async () => {
        const saved = stubNews([ME]);
        const sent = phones([
            { fid: "fid-me-1", locale: "en", member: ME },
            { fid: "fid-me-2", locale: "ar", member: ME },
            { fid: "fid-other", locale: "en", member: OTHER },
        ]);
        await notifyMembers([ME, OTHER], "booking_cancelled_by_gym", { item: "Yoga" });
        const id = String(saved[0]._id);
        expect(sent().map((m) => m.data.newsId)).toEqual([id, id, undefined]);
        for (const m of sent()) for (const v of Object.values(m.data)) expect(typeof v).toBe("string");
    });

    it("does not keep the card-tap question", async () => {
        const saved = stubNews();
        const sent = phones([{ fid: "fid-me-1", locale: "en", member: ME }]);
        await notifyMember(ME, "checkin_choice", { entryId: "e1" });
        expect(saved).toEqual([]);
        expect(sent()[0].data).toEqual({ kind: "checkin_choice", section: "checkin", entryId: "e1" });
    });

    it("still sends the push when News cannot be saved", async () => {
        stubNews();
        MemberNews.insertMany.mockRejectedValue(new Error("db down"));
        const sent = phones([{ fid: "fid-me-1", locale: "en", member: ME }]);
        await expect(notifyMember(ME, "order_expired", { orderNo: "AO-1" })).resolves.toMatchObject({ sent: 1 });
        expect(sent()[0].data).not.toHaveProperty("newsId");
    });

    it("keeps one the gym wrote for people without a phone too", async () => {
        const saved = stubNews([ME, OTHER]);
        phones([{ fid: "fid-me-1", locale: "en", member: ME }]);
        const en = { title: "Ramadan hours", body: "Open 8pm to 2am." };
        await sendCustomToMembers([ME, OTHER], { en, ar: null }, "home");
        expect(saved.map((r) => r.member)).toEqual([ME, OTHER]);
        expect(saved[1]).toMatchObject({ kind: "custom", section: "home", en, ar: { title: "", body: "" } });
    });
});

describe("the News routes", () => {
    const row = (n, extra = {}) => ({
        _id: `64b000000000000000000d${String(n).padStart(2, "0")}`,
        kind: "custom", section: "home", en: { title: `T${n}`, body: "B" }, ar: { title: "", body: "" }, readAt: null, ...extra,
    });

    it("lists the member's own news, newest first, with a cursor only when there is more", async () => {
        vi.spyOn(MemberNews, "countDocuments").mockReturnValue(chain(3));
        vi.spyOn(MemberNews, "find").mockReturnValue(chain((q) => [row(9), row(8, { readAt: new Date(), ar: { title: "ع", body: "ن" } }), row(7)].slice(0, q.n)));
        const page = res();
        await getNews(req({ query: { limit: "2", before: NEWS, unread: "true" } }), page);
        expect(MemberNews.find).toHaveBeenCalledWith({ member: ME, _id: { $lt: NEWS }, readAt: null });
        const body = page.json.mock.calls[0][0];
        expect(body).toMatchObject({ unread: 3, nextCursor: row(8)._id });
        expect(body.items.map((i) => [i.read, i.ar])).toEqual([[false, null], [true, { title: "ع", body: "ن" }]]);

        const last = res();
        await getNews(req({ query: { limit: "3" } }), last);
        expect(MemberNews.find).toHaveBeenLastCalledWith({ member: ME });
        expect(last.json.mock.calls[0][0].nextCursor).toBeNull();
    });

    it("marks only the signed-in member's news, and only up to what they saw", async () => {
        vi.spyOn(MemberNews, "countDocuments").mockReturnValue(chain(1));
        const one = vi.spyOn(MemberNews, "updateOne").mockReturnValue(chain({}));
        const all = vi.spyOn(MemberNews, "updateMany").mockReturnValue(chain({}));
        const a = res();
        await readNews(req({ params: { newsId: NEWS } }), a);
        expect(one.mock.calls[0][0]).toEqual({ _id: NEWS, member: ME, readAt: null });
        expect(a.json).toHaveBeenCalledWith({ unread: 1 });
        await readAllNews(req({ body: { upTo: NEWS } }), res());
        expect(all.mock.calls[0][0]).toEqual({ member: ME, readAt: null, _id: { $lte: NEWS } });
    });

    it("refuses ids that are not ids, such as query operators", async () => {
        const find = vi.spyOn(MemberNews, "find");
        const update = vi.spyOn(MemberNews, "updateMany");
        for (const [route, extra] of [
            [getNews, { query: { before: { $gt: "" } } }],
            [getNews, { query: { before: "x" } }],
            [readNews, { params: { newsId: "x" } }],
            [readAllNews, { body: {} }],
            [readAllNews, { body: { upTo: { $gt: "" } } }],
        ]) {
            const r = res();
            await route(req(extra), r);
            expect(r.status).toHaveBeenCalledWith(400);
        }
        expect(find).not.toHaveBeenCalled();
        expect(update).not.toHaveBeenCalled();
    });

    it("counts unread news and the orders waiting for the member", async () => {
        const now = new Date("2026-12-20T10:00:00Z");
        vi.spyOn(MemberNews, "countDocuments").mockReturnValue(chain(4));
        const orders = vi.spyOn(MemberOrder, "countDocuments").mockReturnValue(chain(2));
        expect(await badges({ memberId: ME, config: { modules: { purchases: true } }, now })).toEqual({ news: 4, orders: 2 });
        expect(orders).toHaveBeenCalledWith({
            memberId: ME,
            status: "pending_payment",
            paymentMode: { $in: ["instapay", "online"] },
            $or: [{ expiresAt: null }, { expiresAt: { $gt: now } }],
        });
        const off = res();
        await getBadges(req({ memberAppConfig: { modules: {} } }), off);
        expect(off.json).toHaveBeenCalledWith({ news: 4, orders: 0 });
        expect(orders).toHaveBeenCalledTimes(1);
    });
});
