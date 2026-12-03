const fs = require("fs");
const os = require("os");
const path = require("path");
const { assertAllowedUpload, detectMimeFromBuffer } = require("./fileMagic");

describe("fileMagic", () => {
    it("rejects PHP content disguised as JPEG", () => {
        const mime = detectMimeFromBuffer(Buffer.from("<?php echo 'pwned'; ?>"));
        expect(mime).toBeNull();
    });

    it("accepts JPEG magic bytes", () => {
        const mime = detectMimeFromBuffer(Buffer.from([0xff, 0xd8, 0xff, 0xe0]));
        expect(mime).toBe("image/jpeg");
    });

    it("detects WhatsApp voice note OGG and MP4 brands", () => {
        const { resolveInboxMime } = require("./fileMagic");
        expect(detectMimeFromBuffer(Buffer.from([0x4f, 0x67, 0x67, 0x53, 0x00]))).toBe("audio/ogg");
        const mp4 = Buffer.alloc(12);
        mp4.writeUInt32BE(0, 0);
        mp4.write("ftyp", 4);
        mp4.write("isom", 8);
        expect(detectMimeFromBuffer(mp4)).toBe("video/mp4");
        const m4a = Buffer.alloc(12);
        m4a.writeUInt32BE(0, 0);
        m4a.write("ftyp", 4);
        m4a.write("M4A ", 8);
        expect(detectMimeFromBuffer(m4a)).toBe("audio/mp4");
        expect(resolveInboxMime(mp4, "audio/mp4", "voice")).toBe("audio/mp4");
    });

    it("rejects spoofed uploads on disk", async () => {
        const tmp = path.join(os.tmpdir(), `spoof-${Date.now()}.jpg`);
        await fs.promises.writeFile(tmp, "<?php echo 'pwned'; ?>");
        try {
            await expect(assertAllowedUpload(tmp)).rejects.toMatchObject({
                statusCode: 400,
            });
        } finally {
            await fs.promises.unlink(tmp);
        }
    });
});
