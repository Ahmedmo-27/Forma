import { createRequire } from "node:module";
import { describe, expect, it, vi, afterEach } from "vitest";
import mongoose from "mongoose";

const require = createRequire(import.meta.url);
const InboxMessage = require("../../models/InboxMessage");
const { updateMessageStatusByExternalId, STATUS_RANK, mergeAttachments } = require("./inboxService");

afterEach(() => {
    vi.restoreAllMocks();
});

describe("mergeAttachments", () => {
    it("folds waMedia onto existing outbound attachments without dropping names", () => {
        const merged = mergeAttachments(
            [{ type: "image", mimeType: "image/jpeg", name: "shot.jpg", waMedia: null }],
            [{ type: "image", mimeType: "image/jpeg", waMedia: "{\"key\":{}}" }]
        );
        expect(merged[0]).toMatchObject({
            type: "image",
            name: "shot.jpg",
            waMedia: "{\"key\":{}}",
        });
    });
});

describe("updateMessageStatusByExternalId", () => {
    it("upgrades sent → delivered → read and never demotes", async () => {
        const id = new mongoose.Types.ObjectId();
        const conversationId = new mongoose.Types.ObjectId();
        const channelId = new mongoose.Types.ObjectId();

        const leanFind = vi.fn()
            .mockResolvedValueOnce({ _id: id, status: "sent", conversationId })
            .mockResolvedValueOnce({ _id: id, status: "delivered", conversationId })
            .mockResolvedValueOnce({ _id: id, status: "read", conversationId });
        vi.spyOn(InboxMessage, "findOne").mockReturnValue({
            select: () => ({ lean: leanFind }),
        });
        const leanUpdate = vi.fn()
            .mockResolvedValueOnce({ _id: id, status: "delivered", conversationId })
            .mockResolvedValueOnce({ _id: id, status: "read", conversationId });
        vi.spyOn(InboxMessage, "findOneAndUpdate").mockReturnValue({
            select: () => ({ lean: leanUpdate }),
        });

        const delivered = await updateMessageStatusByExternalId({
            tenantId: "t1",
            channelId,
            externalMessageId: "WA1",
            status: "delivered",
        });
        expect(delivered.status).toBe("delivered");
        expect(STATUS_RANK.read).toBeGreaterThan(STATUS_RANK.delivered);

        const read = await updateMessageStatusByExternalId({
            tenantId: "t1",
            channelId,
            externalMessageId: "WA1",
            status: "read",
        });
        expect(read.status).toBe("read");

        // Demotion attempt — findOne returns read, update should not run a demotion.
        const demoted = await updateMessageStatusByExternalId({
            tenantId: "t1",
            channelId,
            externalMessageId: "WA1",
            status: "delivered",
        });
        expect(demoted.status).toBe("read");
        expect(leanUpdate).toHaveBeenCalledTimes(2);
    });
});
