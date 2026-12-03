import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const {
    serializeWaMedia,
    attachWaMediaRefs,
    reviveWaMedia,
    publicAttachments,
    publicMessage,
} = require("./mediaProxy");

// Mirrors Baileys BufferJSON: Node's Buffer.toJSON runs before the replacer.
const BufferJSON = {
    replacer(_k, value) {
        if (Buffer.isBuffer(value) || value instanceof Uint8Array || value?.type === "Buffer") {
            return { type: "Buffer", data: Buffer.from(value?.data || value).toString("base64") };
        }
        return value;
    },
    reviver(_k, value) {
        if (typeof value === "object" && value !== null && value.type === "Buffer" && typeof value.data === "string") {
            return Buffer.from(value.data, "base64");
        }
        return value;
    },
};

describe("mediaProxy waMedia refs", () => {
    it("serializes and revives mediaKey buffers for on-demand download", () => {
        const mediaKey = Buffer.from("0123456789abcdef0123456789abcdef");
        const raw = {
            key: { remoteJid: "201001234567@s.whatsapp.net", id: "MID1", fromMe: false },
            message: {
                audioMessage: {
                    mimetype: "audio/ogg; codecs=opus",
                    mediaKey,
                    directPath: "/v/t62/voice",
                    url: "https://mmg.whatsapp.net/v/t62/voice",
                },
            },
        };
        const json = serializeWaMedia(raw, raw.message, BufferJSON);
        expect(typeof json).toBe("string");
        expect(json).toContain("audioMessage");

        const revived = reviveWaMedia(json, BufferJSON);
        expect(Buffer.isBuffer(revived.message.audioMessage.mediaKey)).toBe(true);
        expect(revived.message.audioMessage.mediaKey.equals(mediaKey)).toBe(true);
        expect(revived.key.id).toBe("MID1");
    });

    it("attaches waMedia onto the first downloadable attachment only", () => {
        const raw = {
            key: { remoteJid: "201001234567@s.whatsapp.net", id: "IMG1", fromMe: false },
            message: {
                imageMessage: {
                    mimetype: "image/jpeg",
                    mediaKey: Buffer.from("abcdefghijklmnopabcdefghijklmnop"),
                    url: "https://mmg.whatsapp.net/v/t62/img",
                    directPath: "/v/t62/img",
                },
            },
        };
        const next = attachWaMediaRefs(
            raw,
            [{ type: "image", mimeType: "image/jpeg" }],
            BufferJSON
        );
        expect(next[0].waMedia).toContain("imageMessage");
        expect(next[0].url).toBeUndefined();
    });

    it("redacts waMedia from public API attachments and marks proxy urls", () => {
        const message = {
            _id: "m1",
            attachments: [
                { type: "voice", mimeType: "audio/ogg", waMedia: "{\"key\":{}}" },
                { type: "location" },
            ],
        };
        expect(publicAttachments(message)).toEqual([
            { type: "voice", mimeType: "audio/ogg; codecs=opus", name: null, url: "proxy", media: true, thumbnail: null },
            { type: "location", mimeType: null, name: null, url: null, media: false, thumbnail: null },
        ]);
        expect(publicMessage(message).attachments[0].waMedia).toBeUndefined();
    });

    it("picks plain CDN fields from proto-like media objects", () => {
        const { pickMediaPayload } = require("./mediaProxy");
        const mediaKey = Buffer.from("0123456789abcdef0123456789abcdef");
        const picked = pickMediaPayload({
            mimetype: "audio/ogg; codecs=opus",
            mediaKey,
            directPath: "/v/t62/voice",
            url: "https://mmg.whatsapp.net/v/t62/voice",
            junk: { nested: true },
        });
        expect(picked.junk).toBeUndefined();
        expect(Buffer.isBuffer(picked.mediaKey)).toBe(true);
        expect(picked.directPath).toBe("/v/t62/voice");
    });
});
