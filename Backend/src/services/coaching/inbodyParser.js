const path = require("path");
const sharp = require("sharp");
const logger = require("../../utils/logger");
const { detectMimeFromBuffer } = require("../../utils/fileMagic");
const { cleanDigits, readPage } = require("./inbodyNormalize");

/**
 * Reads the numbers off an InBody printout (photo or PDF) on our own server: no outside service.
 *   - PDF with text (LookinBody exports): the text is read directly (unpdf).
 *   - Photo, or a scanned PDF: OCR with tesseract.js and the English model shipped in node_modules.
 * Then `parseInbodyText` finds each result by its printed label. For photos, inbodyNormalize.js also reads rows
 * whose labels the photo cut off and bar values under their ticks; those weak readings only fill a field when the
 * sheet's own arithmetic agrees with them (see CONSISTENCY).
 *
 * The result is only a draft: the member app shows it in an editable form and the member must confirm every
 * number before anything is saved (OCR can misread a digit).
 */

/**
 * Field -> [min, max]: the maxima of models/BodyMeasurement.js, with minima no real result goes under. A 0 read off
 * a sheet is a checkbox or a tick mark, never a measurement, so it must not reach the form.
 */
const LIMITS = {
    weightKg: [20, 400],
    skeletalMuscleMassKg: [5, 200],
    bodyFatMassKg: [0.5, 300],
    bodyFatPct: [1, 80],
    bmi: [10, 100],
    visceralFatLevel: [1, 60],
    bmrKcal: [500, 6000],
    totalBodyWaterL: [5, 150],
    proteinKg: [1, 100],
    mineralKg: [0.5, 50],
    inbodyScore: [10, 120],
};
const FIELDS = Object.keys(LIMITS);
const MASS_FIELDS = new Set(["weightKg", "skeletalMuscleMassKg", "bodyFatMassKg", "proteinKg", "mineralKg"]);
/** Printed with one decimal on InBody sheets, so "223" read for body fat % is a lost point: 22.3. */
const ONE_DECIMAL = new Set(["weightKg", "skeletalMuscleMassKg", "bodyFatMassKg", "bodyFatPct", "bmi", "totalBodyWaterL", "proteinKg", "mineralKg"]);

/**
 * Printed labels, most specific first. `null` marks look-alike labels that must not be read as a field
 * (e.g. "Fat Free Mass", "Target Weight"): they still cut a line into segments.
 */
const LABELS = [
    [null, /\b(?:target|ideal|standard)\s+weight\b|\bweight\s+control\b|\b(?:fat|muscle)\s+control\b/i],
    [null, /\bfat\s*free\s*mass\b|\bsoft\s+lean\s+mass\b|\blean\s+body\s+mass\b|\bvisceral\s+fat\s+area\b|\bwaist[\s-]*hip\b/i],
    // Research Parameters: "Bone Mineral Content 3.84" is not the body composition minerals (4.68). OCR often
    // drops "Bone", so "Mineral Content" alone is enough.
    [null, /\bminerals?\s*content\b/i],
    ["bodyFatPct", /\bpercent\s+body\s+fat\b|\bbody\s+fat\s+percent(?:age)?\b|\bPBF\b/i],
    ["bodyFatMassKg", /\bbody\s+fat\s+mass\b|\bBFM\b/i],
    ["skeletalMuscleMassKg", /\bskeletal\s+muscle\s+mass\b|\bSMM\b/i],
    ["totalBodyWaterL", /\btotal\s+body\s+water\b|\bTBW\b/i],
    ["visceralFatLevel", /\bvisceral\s*fat\s*level\b/i],
    // Tolerates the letters OCR drops from the small print ("BasaMeaboicRate").
    ["bmrKcal", /\bbas[a-z]*\s*met?[a-z]*\s*rate\b|\bBMR\b/i],
    ["inbodyScore", /\binbody\s*score\b/i],
    ["bmi", /\bbody\s+mass\s+index\b|\bBMI\b/i],
    ["proteinKg", /\bprotein\b/i],
    ["mineralKg", /\bminerals?\b/i],
    ["weightKg", /\bweight\b/i],
];

function round1(v) {
    return Math.round(v * 10) / 10;
}

/**
 * The evaluation panel ("PBF ☑Normal ☐Under ☐Over"): its check boxes read as 0, and it holds no result. Only an
 * evaluation word before the first number marks it, so a value followed by its rating ("18.4 Over") still counts.
 */
const EVALUATION = /^[^\d]*\b(?:normal|under|over|balanced|unbalanced)\b/i;

/** The score is the only "NN/100" on the sheet, wherever its label ended up. OCR may split it: "9 0/100". */
function scoreIn(line) {
    const m = line.match(/(?:\b(\d)[ \t])?(\d{1,3})\s*\/\s*100\b/);
    if (!m) return null;
    if (m[2].length >= 2) return { v: Number(m[2]), unsure: false };
    return m[1] ? { v: Number(m[1] + m[2]), unsure: true } : null;
}

/** The visceral fat level is the only "Level N" on the sheet; the value often lands lines below its label. */
function levelIn(line) {
    const m = line.match(/\blevel[ \t]+(\d{1,2})\b(?![.\d])/i);
    return m ? { v: Number(m[1]), unsure: false } : null;
}

/** Every label match on a line, left to right, overlaps dropped (the earlier, longer label wins). */
function labelHits(line) {
    const hits = [];
    for (const [field, re] of LABELS) {
        const g = new RegExp(re.source, "gi");
        let m;
        while ((m = g.exec(line))) hits.push({ field, start: m.index, end: m.index + m[0].length });
    }
    hits.sort((a, b) => a.start - b.start || b.end - b.start - (a.end - a.start));
    const kept = [];
    for (const h of hits) if (!kept.length || h.start >= kept[kept.length - 1].end) kept.push(h);
    return kept;
}

/**
 * The measured value in the text after a label, as `{ v, unsure }`. Drops units in brackets, normal ranges
 * ("(40.1 ~ 49.1)"), and the tick marks of a bar chart (an increasing run of numbers): on InBody bars the value
 * comes after them. `unsure` marks a reading the OCR split ("22 5" for 22.5).
 */
function valueIn(segment, field) {
    const s = segment
        .replace(/\((?:kg|l|%|kg\/m2|kg\/m²|kcal|lbs?|points?)\)/gi, " ")
        .replace(/\(?\s*\d+(?:\.\d+)?\s*[~～-]\s*\d+(?:\.\d+)?\s*\)?/g, " ");
    if (field === "inbodyScore") {
        const score = s.match(/(\d{1,3})\s*\/\s*100/);
        if (score) return { v: Number(score[1]), unsure: false };
    }
    const tokens = s.match(/\d+(?:\.\d+)?/g) || [];
    if (tokens.length === 0) return null;
    if (tokens.length < 4) return { v: Number(tokens[0]), unsure: false };
    // A bar chart row: ticks first, the member's value last.
    const bar = s.lastIndexOf("%");
    const tail = bar >= 0 ? s.slice(bar + 1).match(/\d+(?:\.\d+)?(?:\s+\d\b)?/) : null;
    const last = tail ? tail[0] : tokens.length >= 2 && /^\d$/.test(tokens.at(-1)) && /^\d+$/.test(tokens.at(-2))
        ? `${tokens.at(-2)} ${tokens.at(-1)}`
        : tokens.at(-1);
    const split = last.match(/^(\d+)\s+(\d)$/);
    if (split) return { v: Number(`${split[1]}.${split[2]}`), unsure: true };
    return { v: Number(last), unsure: false };
}

/** "2026.12.01" / "2026-12-01" / "2026/12/01". Day-first dates are ambiguous, so they are left to the member. */
function dateIn(text, now) {
    const m = text.match(/\b(20\d{2})[./-](\d{1,2})[./-](\d{1,2})\b/);
    if (!m) return null;
    const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    const date = new Date(Date.UTC(y, mo - 1, d, 12));
    if (date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d) return null;
    const t = date.getTime();
    if (t > now.getTime() + 24 * 3600 * 1000 || t < now.getTime() - 366 * 24 * 3600 * 1000) return null;
    return `${m[1]}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** A reading out of range that is a one-decimal value with its point lost ("223" -> 22.3), or null. */
function lostPoint(field, v) {
    if (!ONE_DECIMAL.has(field) || !Number.isInteger(v) || v < 100) return null;
    const fixed = v / 10;
    const [min, max] = LIMITS[field];
    return fixed >= min && fixed <= max ? round1(fixed) : null;
}

/**
 * Numbers printed on the sheet that are not form fields but tie the fields together. Read only to check weak
 * readings: they never fill a field themselves (a "Target Weight" is not the member's weight).
 */
const CHECKS = {
    fatFreeMass: [/\bfat\s*free\s*mass\b[^\d\n]{0,12}?(\d+(?:\.\d+)?)/i, [10, 300]],
    targetWeight: [/\btarget\s*weight\b[^\d\n]{0,8}?(\d+(?:\.\d+)?)/i, [20, 400]],
    weightControl: [/\bweight\s*control\b[^\d+\-\n]{0,8}?([+-]?)\s*(\d+(?:\.\d+)?)/i, [0, 100]],
    heightCm: [/\bheight\b[^\d\n]{0,6}?(\d{3}(?:\.\d)?)\s*cm\b/i, [100, 250]],
};

function checksIn(line, checks) {
    for (const [name, [re, [min, max]]] of Object.entries(CHECKS)) {
        const m = line.match(re);
        if (!m) continue;
        const v = Number(m[m.length - 1]);
        if (v < min || v > max) continue;
        checks[name].push(name === "weightControl" && m[1] === "-" ? -v : v);
    }
}

/**
 * The sheet's own arithmetic, for checking a weak reading against the other numbers. Each entry: the names it
 * uses, how far apart the two sides may be (printed values are rounded), and the two sides.
 */
const CONSISTENCY = [
    // Body composition: water + protein + minerals + fat = weight.
    [["weightKg", "totalBodyWaterL", "proteinKg", "mineralKg", "bodyFatMassKg"], 0.4,
        (k) => [k.weightKg, k.totalBodyWaterL + k.proteinKg + k.mineralKg + k.bodyFatMassKg]],
    [["fatFreeMass", "totalBodyWaterL", "proteinKg", "mineralKg"], 0.35,
        (k) => [k.fatFreeMass, k.totalBodyWaterL + k.proteinKg + k.mineralKg]],
    [["weightKg", "fatFreeMass", "bodyFatMassKg"], 0.25, (k) => [k.weightKg, k.fatFreeMass + k.bodyFatMassKg]],
    [["bodyFatMassKg", "weightKg", "bodyFatPct"], 0.35, (k) => [k.bodyFatMassKg, (k.weightKg * k.bodyFatPct) / 100]],
    // Weight control is target minus current weight.
    [["weightKg", "targetWeight", "weightControl"], 0.15, (k) => [k.weightKg, k.targetWeight - k.weightControl]],
    [["bmi", "weightKg", "heightCm"], 0.25, (k) => [k.bmi, k.weightKg / (k.heightCm / 100) ** 2]],
];

/** "agrees", "disagrees" or "unknown" (no rule can be worked out with what is known). */
function consistency(field, v, known) {
    const k = { ...known, [field]: v };
    let agrees = false;
    for (const [names, tolerance, sides] of CONSISTENCY) {
        if (!names.includes(field) || names.some((n) => k[n] == null)) continue;
        const [a, b] = sides(k);
        if (Math.abs(a - b) > tolerance) return "disagrees";
        agrees = true;
    }
    return agrees ? "agrees" : "unknown";
}

function mostFrequent(list) {
    const counts = new Map();
    for (const v of list) counts.set(v, (counts.get(v) || 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

/**
 * Fills fields the labelled text left empty from weak readings (`{ field, v, pass }`, from inbodyNormalize.js).
 * A value is taken only when the sheet's arithmetic agrees with it, and only one of a field's values does; when a
 * rule disagrees, or none can be worked out, the field stays empty. A weak reading never replaces a labelled one.
 * Accepted values feed the checks of the next ones.
 */
function fillFromWeak(values, weak, checks) {
    const known = { ...checks };
    for (const f of FIELDS) if (values[f] != null) known[f] = values[f];
    const candidates = new Map();
    for (const r of weak) {
        if (values[r.field] != null || !LIMITS[r.field]) continue;
        const [min, max] = LIMITS[r.field];
        const v = round1(r.v);
        if (v < min || v > max) continue;
        if (!candidates.has(r.field)) candidates.set(r.field, new Set());
        candidates.get(r.field).add(v);
    }
    for (let round = 0; round < 3; round++) {
        for (const [field, readValues] of candidates) {
            const agreeing = [...readValues].filter((v) => consistency(field, v, known) === "agrees");
            if (agreeing.length === 1) {
                values[field] = known[field] = agreeing[0];
                candidates.delete(field);
            }
        }
    }
    // What no rule could check stays empty for the member to type: the OCR passes of one photo repeat the same
    // misread, so two of them agreeing proves nothing.
}

/**
 * Finds each result in the printout's text (one or more OCR passes, joined). When a value is read more than once
 * the most frequent reading wins. A field is `unsure` when readings disagree or a decimal point had to be put
 * back; the app asks the member to check those with extra care. A field read only out of range is left empty
 * and listed in `dropped`, so the member types it from the printout. `weak` readings (photo layout, see
 * fillFromWeak) can fill what is still empty.
 */
function parseInbodyText(text, now = new Date(), weak = []) {
    const readings = Object.fromEntries(FIELDS.map((f) => [f, []]));
    const checkReadings = Object.fromEntries(Object.keys(CHECKS).map((c) => [c, []]));
    const cleaned = cleanDigits(String(text || ""));
    for (const line of cleaned.split(/\r?\n/)) {
        checksIn(line, checkReadings);
        const pounds = /\blbs?\b/i.test(line);
        const hits = labelHits(line);
        const score = scoreIn(line);
        hits.forEach((hit, i) => {
            if (!hit.field || (hit.field === "inbodyScore" && score)) return;
            const segment = line.slice(hit.end, i + 1 < hits.length ? hits[i + 1].start : undefined);
            if (EVALUATION.test(segment)) return;
            const read = valueIn(segment, hit.field);
            if (!read) return;
            let v = read.v;
            if (pounds && MASS_FIELDS.has(hit.field)) v = v / 2.20462;
            // One decimal, as the app and web forms take it (minerals print as 4.68: kept as 4.7).
            readings[hit.field].push({ v: round1(v), unsure: read.unsure });
        });
        // Read by their shape rather than a label: once per line, so a labelled line doesn't count twice.
        if (score) readings.inbodyScore.push(score);
        const level = levelIn(line);
        if (level) readings.visceralFatLevel.push(level);
    }

    const values = {};
    const dropped = [];
    const unsure = [];
    for (const field of FIELDS) {
        const [min, max] = LIMITS[field];
        const usable = [];
        for (const r of readings[field]) {
            if (r.v >= min && r.v <= max) usable.push(r);
            else {
                const fixed = lostPoint(field, r.v);
                if (fixed != null) usable.push({ v: fixed, unsure: true });
            }
        }
        if (usable.length === 0) {
            values[field] = null;
            if (readings[field].length) dropped.push(field);
            continue;
        }
        const counts = new Map();
        for (const r of usable) counts.set(r.v, (counts.get(r.v) || 0) + (r.unsure ? 0.5 : 1));
        const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1]);
        values[field] = ranked[0][0];
        const winnerSure = usable.some((r) => r.v === ranked[0][0] && !r.unsure);
        if (ranked.length > 1 || !winnerSure) unsure.push(field);
    }
    if (weak.length) {
        const checks = {};
        for (const [name, list] of Object.entries(checkReadings)) {
            const v = mostFrequent(list);
            if (v != null) checks[name] = v;
        }
        fillFromWeak(values, weak, checks);
    }
    const found = FIELDS.filter((f) => values[f] != null);
    return { values, measuredOn: dateIn(cleaned, now), found, dropped, unsure };
}

class InbodyParseError extends Error {
    constructor(status, code, message) {
        super(message);
        this.status = status;
        this.code = code;
    }
}

// One OCR worker, created on first use and closed after a quiet spell so it doesn't hold memory all day.
const IDLE_MS = 5 * 60 * 1000;
let workerPromise = null;
let idleTimer = null;
let queue = Promise.resolve();

function getWorker() {
    if (!workerPromise) {
        const { createWorker } = require("tesseract.js");
        const langPath = path.join(path.dirname(require.resolve("@tesseract.js-data/eng/package.json")), "4.0.0_best_int");
        workerPromise = createWorker("eng", 1, { langPath, cacheMethod: "none", gzip: true })
            .then(async (worker) => {
                await worker.setParameters({ user_defined_dpi: "300" }); // phone photos carry no DPI
                return worker;
            })
            .catch((error) => {
                workerPromise = null;
                throw error;
            });
    }
    return workerPromise;
}

function scheduleIdleClose() {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
        const current = workerPromise;
        workerPromise = null;
        if (current) current.then((w) => w.terminate()).catch(() => {});
    }, IDLE_MS);
    idleTimer.unref?.();
}

/** Stops the OCR worker now (tests, shutdown). */
async function closeOcr() {
    clearTimeout(idleTimer);
    const current = workerPromise;
    workerPromise = null;
    if (current) await current.then((w) => w.terminate()).catch(() => {});
}

/**
 * OCR one image in three passes and join the texts: the parser votes across them, and a field the passes disagree
 * on is flagged for the member.
 *   - The whole page twice, with different clean-up (photos blur differently).
 *   - The right 40% alone. On a full InBody sheet that is the side panel (score, visceral fat, research
 *     parameters): on the whole page tesseract glues its lines onto the tables beside it and loses them.
 *     On any other photo the crop is only extra text with no labels in it.
 * Jobs run one at a time: a printout is ~1-2 s of CPU per pass and this keeps memory flat.
 * Returns `{ text, pages }`: `pages` are the whole-page passes' lines with word positions, for inbodyNormalize.
 */
function ocr(imageBuffer) {
    const job = queue.then(async () => {
        const { data: upright, info } = await sharp(imageBuffer).rotate().greyscale().toBuffer({ resolveWithObject: true });
        const base = sharp(upright);
        const left = Math.round(info.width * 0.6);
        // psm 6 (tesseract's default, one block) for the page; 4 (one column of lines) suits the side panel.
        const passes = [
            { psm: "6", page: true, image: base.clone().resize({ width: 2000, height: 3000, fit: "inside" }).normalize() },
            {
                psm: "6",
                page: true,
                image: base.clone().resize({ width: 2400, height: 3600, fit: "inside" }).normalize().sharpen(),
            },
            {
                psm: "4",
                page: false,
                image: base
                    .clone()
                    .extract({ left, top: 0, width: info.width - left, height: info.height })
                    .resize({ width: 2000, height: 3000, fit: "inside" })
                    .normalize(),
            },
        ];
        const worker = await getWorker();
        const texts = [];
        const pages = [];
        for (const pass of passes) {
            await worker.setParameters({ tessedit_pageseg_mode: pass.psm });
            const { data: png, info: size } = await pass.image.png().toBuffer({ resolveWithObject: true });
            const { data } = await worker.recognize(png, {}, { text: true, blocks: pass.page });
            texts.push(data.text || "");
            if (pass.page) pages.push({ width: size.width, height: size.height, lines: linesOf(data.blocks) });
        }
        return { text: texts.join("\n"), pages };
    });
    queue = job.catch(() => {});
    return job.finally(scheduleIdleClose);
}

/** tesseract's blocks -> paragraphs -> lines, kept to what inbodyNormalize reads: each word's text and box. */
function linesOf(blocks) {
    const lines = [];
    for (const block of blocks || []) {
        for (const paragraph of block.paragraphs || []) {
            for (const line of paragraph.lines || []) {
                lines.push({ words: (line.words || []).map((w) => ({ text: w.text, bbox: w.bbox })) });
            }
        }
    }
    return lines;
}

/** Weak readings from the whole-page passes, each tagged with its pass. A page that can't be read gives none. */
function layoutReadings(pages) {
    const weak = [];
    pages.forEach((page, pass) => {
        try {
            for (const r of readPage(page)) weak.push({ ...r, pass });
        } catch (error) {
            logger.warn("inbody_parser", "Reading an InBody page layout failed", { error: error?.message });
        }
    });
    return weak;
}

/** Text of a PDF's pages, or OCR of its largest picture when it is a scan with no text layer. */
async function pdfText(buffer) {
    const { getDocumentProxy, extractText, extractImages } = await import("unpdf");
    const pdf = await getDocumentProxy(new Uint8Array(buffer));
    const { text } = await extractText(pdf, { mergePages: true });
    if (/\d/.test(text) && text.replace(/\s/g, "").length > 80) return text;
    const pages = Math.min(pdf.numPages, 2);
    let best = null;
    for (let p = 1; p <= pages; p++) {
        for (const img of await extractImages(pdf, p)) {
            if (!best || img.width * img.height > best.width * best.height) best = img;
        }
    }
    if (!best) return text;
    const channels = best.channels || Math.round(best.data.length / (best.width * best.height));
    const png = await sharp(Buffer.from(best.data), { raw: { width: best.width, height: best.height, channels } })
        .png()
        .toBuffer();
    return ocr(png);
}

/**
 * @param {{ buffer: Buffer, readText?: (buffer: Buffer, mime: string) => Promise<string> }} input
 *   `readText` is for tests (skips OCR).
 * @returns {Promise<{ values: object, measuredOn: string|null, found: string[], dropped: string[], unsure: string[] }>}
 */
async function parseInbodyScan({ buffer, readText, now = new Date() }) {
    const mime = detectMimeFromBuffer(buffer);
    const isPdf = mime === "application/pdf";
    if (!isPdf && (!mime || !mime.startsWith("image/") || mime === "image/svg+xml")) {
        throw new InbodyParseError(400, "INBODY_FILE_TYPE", "Upload a photo (jpeg, png, webp) or a PDF of the printout.");
    }
    let read;
    try {
        read = readText ? await readText(buffer, mime) : isPdf ? await pdfText(buffer) : await ocr(buffer);
    } catch (error) {
        logger.error("inbody_parser", "Reading an InBody printout failed", { mime, error: error?.message });
        throw new InbodyParseError(422, "INBODY_UNREADABLE", "We couldn't read this printout. Enter the numbers yourself.");
    }
    // A PDF's text layer is plain text; OCR also gives the page layout.
    const { text, pages = [] } = typeof read === "string" ? { text: read } : read;
    const result = parseInbodyText(text, now, layoutReadings(pages));
    if (result.found.length === 0) {
        throw new InbodyParseError(
            422,
            "INBODY_NOT_A_REPORT",
            "We couldn't find InBody results in this file. Try a sharper, straight photo or enter the numbers yourself."
        );
    }
    return result;
}

module.exports = { parseInbodyScan, parseInbodyText, closeOcr, InbodyParseError, FIELDS };
