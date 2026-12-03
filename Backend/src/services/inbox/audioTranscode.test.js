import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const { hasFfmpeg, transcodeToMp3, resetFfmpegProbe } = require("./audioTranscode");

describe("audioTranscode", () => {
    it("reports whether ffmpeg is on PATH", async () => {
        resetFfmpegProbe();
        const available = await hasFfmpeg();
        expect(typeof available).toBe("boolean");
    });

    it("transcodes a generated sine wave to mp3 when ffmpeg exists", async () => {
        resetFfmpegProbe();
        if (!(await hasFfmpeg())) {
            expect(await transcodeToMp3(Buffer.from("not-audio"))).toBeNull();
            return;
        }

        // Build a tiny wav in-process so we do not depend on network fixtures.
        const { spawnSync } = require("node:child_process");
        const bin = process.env.FFMPEG_PATH || "ffmpeg";
        const wav = spawnSync(
            bin,
            ["-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "sine=f=440:d=0.15", "-f", "wav", "pipe:1"],
            { encoding: null, maxBuffer: 2 * 1024 * 1024 }
        );
        expect(wav.status).toBe(0);
        expect(Buffer.isBuffer(wav.stdout) && wav.stdout.length > 100).toBe(true);

        const mp3 = await transcodeToMp3(wav.stdout);
        expect(mp3).toBeTruthy();
        // MPEG frame sync (0xff) or ID3 tag (0x49).
        expect(mp3[0] === 0xff || mp3[0] === 0x49).toBe(true);
        expect(mp3.length).toBeGreaterThan(200);
    });
});
