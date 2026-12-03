const { spawn } = require("child_process");
const logger = require("../../utils/logger");

const FFMPEG_BIN = process.env.FFMPEG_PATH || "ffmpeg";
const TRANSCODE_TIMEOUT_MS = 20000;

let ffmpegAvailable = null;

/**
 * Probe once whether ffmpeg can run. Result is cached for the process.
 */
async function hasFfmpeg() {
    if (ffmpegAvailable != null) return ffmpegAvailable;
    ffmpegAvailable = await new Promise((resolve) => {
        const proc = spawn(FFMPEG_BIN, ["-version"], { stdio: ["ignore", "ignore", "ignore"] });
        const timer = setTimeout(() => {
            try { proc.kill("SIGKILL"); } catch { /* ignore */ }
            resolve(false);
        }, 4000);
        proc.on("error", () => {
            clearTimeout(timer);
            resolve(false);
        });
        proc.on("close", (code) => {
            clearTimeout(timer);
            resolve(code === 0);
        });
    });
    if (!ffmpegAvailable) {
        logger.info("inbox", "ffmpeg not available — serving original WhatsApp audio bytes");
    }
    return ffmpegAvailable;
}

/**
 * Transcode an audio buffer to MP3 via ffmpeg stdin/stdout.
 * Returns null when ffmpeg is missing or conversion fails.
 */
async function transcodeToMp3(inputBuffer) {
    if (!Buffer.isBuffer(inputBuffer) || !inputBuffer.length) return null;
    if (!(await hasFfmpeg())) return null;

    return new Promise((resolve) => {
        const proc = spawn(
            FFMPEG_BIN,
            [
                "-hide_banner",
                "-loglevel", "error",
                "-i", "pipe:0",
                "-vn",
                "-c:a", "libmp3lame",
                "-b:a", "64k",
                "-f", "mp3",
                "pipe:1",
            ],
            { stdio: ["pipe", "pipe", "pipe"] }
        );
        const out = [];
        const err = [];
        let settled = false;
        const finish = (value) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            resolve(value);
        };
        const timer = setTimeout(() => {
            try { proc.kill("SIGKILL"); } catch { /* ignore */ }
            finish(null);
        }, TRANSCODE_TIMEOUT_MS);

        proc.stdout.on("data", (chunk) => out.push(chunk));
        proc.stderr.on("data", (chunk) => err.push(chunk));
        proc.on("error", () => finish(null));
        proc.on("close", (code) => {
            if (code !== 0) {
                const msg = Buffer.concat(err).toString("utf8").trim();
                logger.warn("inbox", "ffmpeg voice transcode failed", {
                    code,
                    error: msg.slice(0, 240) || null,
                });
                finish(null);
                return;
            }
            const buffer = Buffer.concat(out);
            finish(buffer.length ? buffer : null);
        });

        proc.stdin.on("error", () => {
            /* ignore EPIPE when ffmpeg exits early */
        });
        proc.stdin.end(inputBuffer);
    });
}

/** Test helper — reset cached probe. */
function resetFfmpegProbe() {
    ffmpegAvailable = null;
}

module.exports = {
    hasFfmpeg,
    transcodeToMp3,
    resetFfmpegProbe,
};
