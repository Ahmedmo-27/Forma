import { createRequire } from "node:module";
import { describe, expect, it, vi, afterEach } from "vitest";
import mongoose from "mongoose";

const require = createRequire(import.meta.url);
const InboxConversation = require("../../models/InboxConversation");
const InboxMessage = require("../../models/InboxMessage");
const InboxChannel = require("../../models/InboxChannel");
const inboxService = require("../../services/inbox/inboxService");
const inboxControllerSource = require("node:fs").readFileSync(
    new URL("../../controllers/inboxController.js", import.meta.url),
    "utf8"
);

afterEach(() => {
    vi.restoreAllMocks();
});

describe("getMessages", () => {
    it("returns chronological messages with stable newest-page ordering", async () => {
        const conversationId = new mongoose.Types.ObjectId();
        vi.spyOn(InboxConversation, "findById").mockResolvedValue({ _id: conversationId });

        const newer = { _id: new mongoose.Types.ObjectId(), timestamp: new Date("2024-06-02T12:00:00Z"), text: "newer" };
        const older = { _id: new mongoose.Types.ObjectId(), timestamp: new Date("2024-06-01T12:00:00Z"), text: "older" };
        const lean = vi.fn().mockResolvedValue([newer, older]);
        const populate = vi.fn().mockReturnValue({ lean });
        const limit = vi.fn().mockReturnValue({ populate });
        const sort = vi.fn().mockReturnValue({ limit });
        vi.spyOn(InboxMessage, "find").mockReturnValue({ sort });

        const result = await inboxService.getMessages({ conversationId: String(conversationId), limit: 50 });

        expect(sort).toHaveBeenCalledWith({ timestamp: -1, _id: -1 });
        expect(result.messages.map((m) => m.text)).toEqual(["older", "newer"]);
        expect(result.hasMore).toBe(false);
    });

    it("sets hasMore when more than the requested window exists", async () => {
        const conversationId = new mongoose.Types.ObjectId();
        vi.spyOn(InboxConversation, "findById").mockResolvedValue({ _id: conversationId });

        const rows = Array.from({ length: 3 }, (_, i) => ({
            _id: new mongoose.Types.ObjectId(),
            timestamp: new Date(1700000000000 - i * 1000),
            text: `m${i}`,
        }));
        const lean = vi.fn().mockResolvedValue(rows);
        const populate = vi.fn().mockReturnValue({ lean });
        const limitFn = vi.fn().mockReturnValue({ populate });
        const sort = vi.fn().mockReturnValue({ limit: limitFn });
        vi.spyOn(InboxMessage, "find").mockReturnValue({ sort });

        const result = await inboxService.getMessages({ conversationId: String(conversationId), limit: 2 });

        expect(limitFn).toHaveBeenCalledWith(3);
        expect(result.messages).toHaveLength(2);
        expect(result.hasMore).toBe(true);
        // Page is the newest 2, chronological after reverse.
        expect(result.messages.map((m) => m.text)).toEqual(["m1", "m0"]);
    });

    it("applies a before cursor when loading earlier history", async () => {
        const conversationId = new mongoose.Types.ObjectId();
        vi.spyOn(InboxConversation, "findById").mockResolvedValue({ _id: conversationId });
        const lean = vi.fn().mockResolvedValue([]);
        const populate = vi.fn().mockReturnValue({ lean });
        const limit = vi.fn().mockReturnValue({ populate });
        const sort = vi.fn().mockReturnValue({ limit });
        const find = vi.spyOn(InboxMessage, "find").mockReturnValue({ sort });

        await inboxService.getMessages({
            conversationId: String(conversationId),
            before: "2024-06-01T00:00:00.000Z",
            limit: 50,
        });

        expect(find).toHaveBeenCalledWith(expect.objectContaining({
            conversationId: String(conversationId),
            timestamp: { $lt: new Date("2024-06-01T00:00:00.000Z") },
        }));
    });
});

describe("listConversations search & per-user isolation", () => {
    function mockOwnedChannels(ids) {
        const lean = vi.fn().mockResolvedValue(ids.map((_id) => ({ _id })));
        const select = vi.fn().mockReturnValue({ lean });
        return vi.spyOn(InboxChannel, "find").mockReturnValue({ select });
    }

    it("matches contact name, snippet, and phone within owned channels", async () => {
        const ownedChannelId = new mongoose.Types.ObjectId();
        mockOwnedChannels([ownedChannelId]);
        const updateMany = vi.spyOn(InboxConversation, "updateMany").mockResolvedValue({});
        const lean = vi.fn().mockResolvedValue([]);
        const populateMember = vi.fn().mockReturnValue({ lean });
        const populateAssignee = vi.fn().mockReturnValue({ populate: populateMember });
        const limit = vi.fn().mockReturnValue({ populate: populateAssignee });
        const skip = vi.fn().mockReturnValue({ limit });
        const sort = vi.fn().mockReturnValue({ skip });
        const find = vi.spyOn(InboxConversation, "find").mockReturnValue({ sort });
        vi.spyOn(InboxConversation, "countDocuments").mockResolvedValue(0);

        await inboxService.listConversations({
            filters: { search: "Sara" },
            userId: new mongoose.Types.ObjectId(),
            skip: 0,
            limit: 30,
        });

        expect(updateMany).toHaveBeenCalledWith(
            expect.objectContaining({ channelId: { $in: [ownedChannelId] } }),
            expect.any(Object)
        );
        expect(find).toHaveBeenCalledWith(expect.objectContaining({
            channelId: { $in: [ownedChannelId] },
            $or: [
                { contactName: expect.any(Object) },
                { lastMessageText: expect.any(Object) },
                { contactExternalId: expect.any(Object) },
            ],
        }));
    });

    it("returns empty without querying conversations when user has no channels or unowned channelId filter", async () => {
        const updateMany = vi.spyOn(InboxConversation, "updateMany").mockResolvedValue({});
        const find = vi.spyOn(InboxConversation, "find");

        const noUser = await inboxService.listConversations({ filters: {}, userId: null });
        expect(noUser).toEqual({ total: 0, items: [] });

        mockOwnedChannels([]);
        const noChannels = await inboxService.listConversations({
            filters: {},
            userId: new mongoose.Types.ObjectId(),
        });
        expect(noChannels).toEqual({ total: 0, items: [] });

        const ownedId = new mongoose.Types.ObjectId();
        const foreignId = new mongoose.Types.ObjectId();
        mockOwnedChannels([ownedId]);
        const foreignFilter = await inboxService.listConversations({
            filters: { channelId: String(foreignId) },
            userId: new mongoose.Types.ObjectId(),
        });
        expect(foreignFilter).toEqual({ total: 0, items: [] });
        expect(updateMany).not.toHaveBeenCalled();
        expect(find).not.toHaveBeenCalled();
    });
});

describe("getConversationOrThrow & startConversationByPhone isolation", () => {
    it("throws 404 when conversation channel is owned by another user or null", async () => {
        const convId = new mongoose.Types.ObjectId();
        const channelId = new mongoose.Types.ObjectId();
        const ownerId = new mongoose.Types.ObjectId();
        const otherUserId = new mongoose.Types.ObjectId();

        vi.spyOn(InboxConversation, "findById").mockResolvedValue({ _id: convId, channelId });
        const lean = vi.fn()
            .mockResolvedValueOnce({ _id: channelId, userId: ownerId })
            .mockResolvedValueOnce({ _id: channelId, userId: null });
        vi.spyOn(InboxChannel, "findById").mockReturnValue({ select: () => ({ lean }) });

        await expect(inboxService.getConversationOrThrow(String(convId), { userId: otherUserId }))
            .rejects.toMatchObject({ status: 404 });
        await expect(inboxService.getConversationOrThrow(String(convId), { userId: ownerId }))
            .rejects.toMatchObject({ status: 404 });
    });

    it("rejects startConversationByPhone for unowned channelId or missing user connected channel", async () => {
        const userId = new mongoose.Types.ObjectId();
        const foreignChannelId = new mongoose.Types.ObjectId();

        await expect(inboxService.startConversationByPhone({
            phone: "+201001234567",
            userId: null,
            tenantId: new mongoose.Types.ObjectId(),
        })).rejects.toMatchObject({ status: 400 });

        vi.spyOn(InboxChannel, "findOne").mockReturnValue({
            lean: vi.fn().mockResolvedValue(null),
            sort: vi.fn().mockReturnValue({ lean: vi.fn().mockResolvedValue(null) }),
        });

        await expect(inboxService.startConversationByPhone({
            phone: "+201001234567",
            channelId: String(foreignChannelId),
            userId,
            tenantId: new mongoose.Types.ObjectId(),
        })).rejects.toMatchObject({ status: 404 });

        await expect(inboxService.startConversationByPhone({
            phone: "+201001234567",
            userId,
            tenantId: new mongoose.Types.ObjectId(),
        })).rejects.toMatchObject({ status: 409, code: "WHATSAPP_NOT_CONNECTED" });
    });
});

describe("recordOutbound", () => {
    it("stores the outbound row and returns a populated message", async () => {
        const conversation = {
            _id: new mongoose.Types.ObjectId(),
            channelId: new mongoose.Types.ObjectId(),
            channelType: "whatsapp",
        };
        const userId = new mongoose.Types.ObjectId();
        const createdId = new mongoose.Types.ObjectId();
        vi.spyOn(InboxMessage, "create").mockResolvedValue({ _id: createdId });
        vi.spyOn(InboxConversation, "updateOne").mockResolvedValue({});
        const lean = vi.fn().mockResolvedValue({
            _id: createdId,
            text: "Thanks",
            direction: "outbound",
            sentBy: { _id: userId, name: "Nour" },
        });
        const populate = vi.fn().mockReturnValue({ lean });
        vi.spyOn(InboxMessage, "findById").mockReturnValue({ populate });

        const message = await inboxService.recordOutbound({
            conversation,
            text: "Thanks",
            userId,
            externalMessageId: "wa.1",
        });

        expect(InboxMessage.create).toHaveBeenCalledWith(expect.objectContaining({
            direction: "outbound",
            text: "Thanks",
            externalMessageId: "wa.1",
            sentBy: userId,
            status: "sent",
        }));
        expect(populate).toHaveBeenCalledWith("sentBy", "name");
        expect(message.sentBy.name).toBe("Nour");
        expect(InboxConversation.updateOne).toHaveBeenCalledWith(
            { _id: conversation._id },
            expect.objectContaining({
                $set: expect.objectContaining({
                    lastMessageText: "Thanks",
                    lastMessageDirection: "outbound",
                    unreadCount: 0,
                    status: "open",
                }),
            })
        );
    });

    it("reuses an echo row on duplicate externalMessageId", async () => {
        const conversation = {
            _id: new mongoose.Types.ObjectId(),
            channelId: new mongoose.Types.ObjectId(),
            channelType: "whatsapp",
        };
        const userId = new mongoose.Types.ObjectId();
        const existingId = new mongoose.Types.ObjectId();
        vi.spyOn(InboxMessage, "create").mockRejectedValue(Object.assign(new Error("dup"), { code: 11000 }));
        vi.spyOn(InboxMessage, "findOneAndUpdate").mockResolvedValue({ _id: existingId });
        vi.spyOn(InboxConversation, "updateOne").mockResolvedValue({});
        const lean = vi.fn().mockResolvedValue({ _id: existingId, sentBy: { name: "Nour" } });
        vi.spyOn(InboxMessage, "findById").mockReturnValue({ populate: () => ({ lean }) });

        const message = await inboxService.recordOutbound({
            conversation,
            text: "Echoed",
            userId,
            externalMessageId: "wa.echo",
        });

        expect(InboxMessage.findOneAndUpdate).toHaveBeenCalledWith(
            { channelId: conversation.channelId, externalMessageId: "wa.echo" },
            { $set: { sentBy: userId, text: "Echoed" } },
            { new: true }
        );
        expect(message._id).toEqual(existingId);
    });
});

describe("inbox message limit", () => {
    it("allows the thread window to expand past 100 for Load earlier", () => {
        expect(inboxControllerSource).toMatch(/Math\.min\(500,/);
        expect(inboxControllerSource).not.toMatch(/Math\.min\(100,\s*Math\.max\(1,\s*Number\.isFinite\(requested\)/);
    });
});

describe("clearLoadedChats", () => {
    it("returns zeros without deleting when user owns no channels", async () => {
        const lean = vi.fn().mockResolvedValue([]);
        const select = vi.fn().mockReturnValue({ lean });
        vi.spyOn(InboxChannel, "find").mockReturnValue({ select });
        const delMsg = vi.spyOn(InboxMessage, "deleteMany");
        const delConv = vi.spyOn(InboxConversation, "deleteMany");

        const result = await inboxService.clearLoadedChats({ userId: "u1", tenantId: "t1" });

        expect(result).toEqual({ deletedConversations: 0, deletedMessages: 0 });
        expect(delMsg).not.toHaveBeenCalled();
        expect(delConv).not.toHaveBeenCalled();
    });

    it("deletes messages and conversations only for channels owned by the user", async () => {
        const ch1 = new mongoose.Types.ObjectId();
        const ch2 = new mongoose.Types.ObjectId();
        const lean = vi.fn().mockResolvedValue([{ _id: ch1 }, { _id: ch2 }]);
        const select = vi.fn().mockReturnValue({ lean });
        vi.spyOn(InboxChannel, "find").mockReturnValue({ select });
        const delMsg = vi.spyOn(InboxMessage, "deleteMany").mockResolvedValue({ deletedCount: 14 });
        const delConv = vi.spyOn(InboxConversation, "deleteMany").mockResolvedValue({ deletedCount: 3 });

        const result = await inboxService.clearLoadedChats({ userId: "u1", tenantId: "t1" });

        expect(InboxChannel.find).toHaveBeenCalledWith({ userId: "u1" });
        expect(delMsg).toHaveBeenCalledWith({ channelId: { $in: [ch1, ch2] } });
        expect(delConv).toHaveBeenCalledWith({ channelId: { $in: [ch1, ch2] } });
        expect(result).toEqual({ deletedConversations: 3, deletedMessages: 14 });
    });
});
