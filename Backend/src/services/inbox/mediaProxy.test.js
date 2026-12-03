import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const {
    serializeWaMedia,
    attachWaMediaRefs,
    reviveWaMedia,
    publicAttachments,
    publicMessage,
    pickMediaPayload,
    responseContentType,
    ensureMediaUrl,
    mediaErrorStatus,
    isPlayableAudioBuffer,
    preparePlayableAudio,
    setCachedMedia,
    getCachedMedia,
    clearCachedMedia,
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

    it("round-trips proto toJSON-style base64 mediaKey into a Buffer", () => {
        const mediaKey = Buffer.from("0123456789abcdef0123456789abcdef");
        const protoLike = {
            mimetype: "audio/ogg; codecs=opus",
            mediaKey,
            directPath: "/v/t62/voice",
            url: "https://a.whatsapp.net/v/t62/voice",
            fileLength: { toNumber: () => 4096 },
            toJSON() {
                return {
                    mimetype: this.mimetype,
                    mediaKey: this.mediaKey.toString("base64"),
                    directPath: this.directPath,
                    url: this.url,
                    fileLength: "4096",
                };
            },
        };
        // pickMediaPayload reads raw fields (not toJSON) so Buffers stay Buffers.
        const picked = pickMediaPayload(protoLike);
        expect(Buffer.isBuffer(picked.mediaKey)).toBe(true);
        expect(picked.url).toContain("mmg.whatsapp.net");

        // Already-stored docs may still have base64 strings from older toJSON path.
        const legacy = JSON.stringify({
            key: { remoteJid: "201001234567@s.whatsapp.net", id: "LEGACY1", fromMe: false },
            message: {
                audioMessage: {
                    mimetype: "audio/ogg; codecs=opus",
                    mediaKey: mediaKey.toString("base64"),
                    directPath: "/v/t62/voice",
                    url: "https://a.whatsapp.net/v/t62/voice",
                },
            },
        });
        const revived = reviveWaMedia(legacy, BufferJSON);
        expect(Buffer.isBuffer(revived.message.audioMessage.mediaKey)).toBe(true);
        expect(revived.message.audioMessage.mediaKey.equals(mediaKey)).toBe(true);
        expect(revived.message.audioMessage.url).toContain("mmg.whatsapp.net");
        expect(revived.message.audioMessage.url).not.toContain("a.whatsapp.net");
    });

    it("synthesizes url from directPath so Baileys downloadMediaMessage gate passes", () => {
        const mediaKey = Buffer.from("0123456789abcdef0123456789abcdef");
        const raw = {
            key: { remoteJid: "201001234567@s.whatsapp.net", id: "MID2", fromMe: true },
            message: {
                audioMessage: {
                    mimetype: "audio/ogg; codecs=opus",
                    mediaKey,
                    directPath: "/v/t62/voice-only",
                    ptt: true,
                },
            },
        };
        const json = serializeWaMedia(raw, raw.message, BufferJSON);
        const revived = reviveWaMedia(json, BufferJSON);
        const media = revived.message.audioMessage;
        expect("url" in media).toBe(true);
        expect(media.url).toBe("https://mmg.whatsapp.net/v/t62/voice-only");
        expect(media.directPath).toBe("/v/t62/voice-only");
        expect(Buffer.isBuffer(media.mediaKey)).toBe(true);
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

    it("sets voice proxy Content-Type to audio/ogg; codecs=opus for OggS payloads", () => {
        const ogg = Buffer.from([0x4f, 0x67, 0x67, 0x53, 0x00, 0x02, 0x00, 0x00]);
        expect(responseContentType(ogg, { type: "voice", mimeType: "audio/ogg" }))
            .toBe("audio/ogg; codecs=opus");
        expect(responseContentType(ogg, { type: "voice", mimeType: "audio/ogg; codecs=opus" }))
            .toBe("audio/ogg; codecs=opus");
        expect(responseContentType(ogg, { type: "audio", mimeType: null }))
            .toBe("audio/ogg; codecs=opus");
    });

    it("rewrites placeholder a.whatsapp.net hosts on ensureMediaUrl", () => {
        const media = {
            directPath: "/v/t62/x",
            url: "https://a.whatsapp.net/v/t62/x",
            mediaKey: Buffer.alloc(32),
        };
        ensureMediaUrl(media);
        expect(media.url).toBe("https://mmg.whatsapp.net/v/t62/x");
    });

    it("reads Boom media error status from output.statusCode", () => {
        expect(mediaErrorStatus({ output: { statusCode: 410 } })).toBe(410);
        expect(mediaErrorStatus({ status: 404 })).toBe(404);
        expect(mediaErrorStatus({ message: "nope" })).toBeNull();
    });

    it("sniffs playable audio magic bytes and rejects garbage", () => {
        const ogg = Buffer.from([0x4f, 0x67, 0x67, 0x53, 0x00, 0x02, 0x00, 0x00]);
        const mp3 = Buffer.from([0x49, 0x44, 0x33, 0x03, 0x00, 0x00, 0x00, 0x00]);
        const junk = Buffer.from([0x00, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07]);
        expect(isPlayableAudioBuffer(ogg)).toBe(true);
        expect(isPlayableAudioBuffer(mp3)).toBe(true);
        expect(isPlayableAudioBuffer(junk)).toBe(false);
    });

    it("preparePlayableAudio keeps mp3 and clears cache entries on demand", async () => {
        const mp3 = Buffer.from([0x49, 0x44, 0x33, 0x03, 0x00, 0x00, 0x00, 0x00, 0xff, 0xfb]);
        const prepared = await preparePlayableAudio(mp3, { type: "voice", mimeType: "audio/ogg" });
        expect(prepared.mimeType).toBe("audio/mpeg");
        expect(prepared.buffer.equals(mp3)).toBe(true);

        setCachedMedia("msgA", 0, { buffer: mp3, mimeType: "audio/mpeg" });
        expect(getCachedMedia("msgA", 0)?.buffer).toBeTruthy();
        clearCachedMedia("msgA", 0);
        expect(getCachedMedia("msgA", 0)).toBeNull();
    });
});
