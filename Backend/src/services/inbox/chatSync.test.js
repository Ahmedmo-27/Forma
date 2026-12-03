import { createRequire } from "node:module";
import { describe, expect, it, vi, afterEach } from "vitest";
import mongoose from "mongoose";

const require = createRequire(import.meta.url);
const InboxConversation = require("../../models/InboxConversation");
const { upsertChatsFromWhatsApp, chatTimestampMs } = require("./chatSync");

afterEach(() => {
    vi.restoreAllMocks();
});

describe("chatSync", () => {
    it("reads seconds or ms timestamps", () => {
        expect(chatTimestampMs({ conversationTimestamp: 1700000000 })).toBe(1700000000 * 1000);
        expect(chatTimestampMs({ conversationTimestamp: 1700000000000 })).toBe(1700000000000);
    });

    it("upserts 1:1 chats and skips groups", async () => {
        const channel = {
            _id: new mongoose.Types.ObjectId(),
            tenantId: new mongoose.Types.ObjectId(),
            type: "whatsapp",
        };
        const findOneAndUpdate = vi.spyOn(InboxConversation, "findOneAndUpdate").mockResolvedValue({});
        const result = await upsertChatsFromWhatsApp({
            channel,
            chats: [
                { id: "201001234567@s.whatsapp.net", conversationTimestamp: 1700000000, name: "Sara" },
                { id: "120363@g.us", conversationTimestamp: 1700000001, name: "Group" },
            ],
            contacts: [{ id: "201001234567@s.whatsapp.net", notify: "Sara N" }],
        });
        expect(result.upserted).toBe(1);
        expect(findOneAndUpdate).toHaveBeenCalledTimes(1);
        expect(findOneAndUpdate.mock.calls[0][0]).toEqual({
            channelId: channel._id,
            contactExternalId: "201001234567",
        });
        expect(findOneAndUpdate.mock.calls[0][1].$set.contactName).toBe("Sara N");
    });
});
