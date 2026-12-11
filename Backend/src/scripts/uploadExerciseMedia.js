/**
 * Upload the exercise library photos built by scripts/exercises/build_library.py to R2, under
 * platform/exercise-media/<key>. Photos already there are skipped, so it can be re-run safely.
 *
 * Usage:
 *   node src/scripts/uploadExerciseMedia.js <media dir> [--dry-run] [--prod]
 *   <media dir> is build_library.py's --media-out folder (it holds exercises/...).
 *   --prod  loads ../prod.env (production bucket). Run with --dry-run first.
 */
const fs = require("fs");
const path = require("path");
const dotenv = require("dotenv");

dotenv.config({ path: path.resolve(__dirname, "../../.env") });
if (process.argv.includes("--prod")) {
    dotenv.config({ path: path.resolve(__dirname, "../../../prod.env"), override: true });
}

const storageService = require("../services/storageService");
const { isPlatformMediaKey, platformStorageKey } = require("../utils/exerciseMedia");
const { detectMimeFromBuffer } = require("../utils/fileMagic");

const CONCURRENCY = 8;

/** Every .webp under <dir>/exercises, as { key, file }. Files whose path isn't a valid key are reported. */
function listMedia(dir) {
    const out = [];
    const invalid = [];
    const walk = (folder) => {
        for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
            const full = path.join(folder, entry.name);
            if (entry.isDirectory()) walk(full);
            else if (entry.name.endsWith(".webp")) {
                const key = path.relative(dir, full).split(path.sep).join("/");
                (isPlatformMediaKey(key) ? out : invalid).push({ key, file: full });
            }
        }
    };
    walk(path.join(dir, "exercises"));
    return { media: out.sort((a, b) => a.key.localeCompare(b.key)), invalid };
}

async function uploadExerciseMedia(dir, { isDryRun = false, log = console.log } = {}) {
    const { media, invalid } = listMedia(dir);
    if (invalid.length) throw new Error(`Unexpected file names, e.g. ${invalid[0].key}`);
    log(`${media.length} photos in ${dir}; bucket ${storageService.bucketName() || "(none)"} ${isDryRun ? "[DRY RUN]" : "[LIVE]"}`);
    storageService.assertConfigured?.();
    let uploaded = 0;
    let skipped = 0;
    let bytes = 0;
    let next = 0;
    const worker = async () => {
        while (next < media.length) {
            const { key, file } = media[next++];
            const storageKey = platformStorageKey(key);
            if (await storageService.platformObjectExists(storageKey)) {
                skipped += 1;
                continue;
            }
            const buffer = fs.readFileSync(file);
            if (detectMimeFromBuffer(buffer) !== "image/webp") throw new Error(`${key} is not a WebP image`);
            bytes += buffer.length;
            if (!isDryRun) await storageService.savePlatformObject(storageKey, buffer, "image/webp");
            uploaded += 1;
            if (uploaded % 200 === 0) log(`  ${uploaded} ${isDryRun ? "to upload" : "uploaded"}...`);
        }
    };
    await Promise.all(Array.from({ length: CONCURRENCY }, worker));
    const mb = (bytes / 1024 / 1024).toFixed(1);
    log(`${isDryRun ? "Would upload" : "Uploaded"} ${uploaded} (${mb} MB); ${skipped} already there.`);
    return { uploaded, skipped, bytes, dryRun: isDryRun };
}

if (require.main === module) {
    const dir = process.argv.slice(2).find((a) => !a.startsWith("--"));
    if (!dir) {
        console.error("Usage: node src/scripts/uploadExerciseMedia.js <media dir> [--dry-run] [--prod]");
        process.exit(1);
    }
    uploadExerciseMedia(path.resolve(dir), { isDryRun: process.argv.includes("--dry-run") })
        .then(() => process.exit(0))
        .catch((err) => {
            console.error("Upload failed:", err.message);
            process.exit(1);
        });
}

module.exports = { uploadExerciseMedia, listMedia };
