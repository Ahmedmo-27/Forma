/**
 * Reads an InBody sheet from OCR word positions, for photos where plain text lines fail:
 *   - the photo cut the left edge off the row labels ("leight" for Weight, "MM" for SMM, "inerals" for Minerals);
 *   - a bar chart's value sits on its own line under the tick marks ("24.1" under "BMI 10.0 15.0 ...");
 *   - the side panel's lines get glued onto the tables beside them.
 *
 * Every number found here is weak evidence: inbodyParser.js only lets it into the form when the sheet's own
 * arithmetic agrees with it (weight = water + protein + minerals + fat, ...). So this file decides *which field*
 * a cut label is, strictly, and never whether its number is right.
 *
 * A cut label is accepted only when all of these hold, so it can't be taken for a look-alike:
 *   - it starts at the page's left edge (that's where the photo cut it) on a whole-page pass;
 *   - it sits inside a known section of the sheet, and only that section's rows are candidates;
 *   - what's left of it is the end of exactly one of those rows' labels (look-alike labels count as rows);
 *   - at least 4 letters are left, or, for 2-letter remains of SMM / BMI / PBF, the row's unit or its tick marks
 *     say the same field.
 */

/**
 * OCR slips inside numbers: "8O.4" -> "80.4", "36,1" -> "36.1". InBody's font also prints a gap after the decimal
 * point, so the OCR gives "80. 6", and a 0 or 1 right after that gap comes out as "()" or "|": "42. ()" -> "42.0".
 */
function cleanDigits(text) {
    return text
        .replace(/(?<=\d)\.[ \t]*(?:\(\)|[oO])(?![\w.])/g, ".0")
        .replace(/(?<=\d)\.[ \t]*[lI|](?![\w.])/g, ".1")
        .replace(/(?<=\d)\.[ \t]+(?=\d)/g, ".")
        .replace(/(?<=\d)[oO](?=[\d.,])|(?<=[\d.,])[oO](?=\d)/g, "0")
        .replace(/(?<=\d)[lI|](?=[\d.,])|(?<=[\d.,])[lI|](?=\d)/g, "1")
        .replace(/(?<=\d),(?=\d)/g, ".");
}

/** Lower-case letters only: "Skeletal Muscle Mass" -> "skeletalmusclemass". */
function letters(text) {
    return String(text).toLowerCase().replace(/[^a-z]/g, "");
}

/**
 * The sheet's left-hand sections, and the rows each one holds. `labels` are the printed names (letters only),
 * `lookalikes` are other things printed in the same section that a cut label must not be taken for. `bars` marks
 * a section of bar charts, whose value sits under the ticks; otherwise the value follows the label on its line.
 */
const SECTIONS = [
    {
        name: "bodycompositionanalysis",
        bars: false,
        rows: {
            totalBodyWaterL: ["totalbodywater"],
            proteinKg: ["protein"],
            mineralKg: ["minerals", "mineral"],
            bodyFatMassKg: ["bodyfatmass"],
        },
        lookalikes: ["softleanmass", "fatfreemass", "nonosseous"],
    },
    {
        name: "musclefatanalysis",
        bars: true,
        rows: {
            weightKg: ["weight"],
            skeletalMuscleMassKg: ["smm", "skeletalmusclemass"],
            bodyFatMassKg: ["bodyfatmass"],
        },
        lookalikes: [],
    },
    {
        name: "obesityanalysis",
        bars: true,
        rows: {
            bmi: ["bmi", "bodymassindex"],
            bodyFatPct: ["pbf", "percentbodyfat"],
        },
        lookalikes: [],
    },
];
/** Headers that end the section above them. */
const SECTION_ENDS = ["segmentalleananalysis", "segmentalfatanalysis", "bodycompositionhistory", "researchparameters"];

/** The unit printed beside each 2-letter row ("MM (kg)", "MI (kg/m²)", "BF (%)"), allowing OCR slips. */
const UNITS = {
    skeletalMuscleMassKg: /\(?\s*k[gqe9]\b|\bk[gqe9]\s*\)/i,
    bmi: /k[gqe9]\s*\/\s*m/i,
    bodyFatPct: /\(\s*%|%\s*\)/,
};

/** Bar chart tick marks: % of normal for weight / SMM / fat mass, absolute for BMI and PBF (male and female). */
const TICKS = {
    weightKg: [55, 70, 85, 100, 115, 130, 145, 160, 175, 190, 205],
    skeletalMuscleMassKg: [70, 80, 90, 100, 110, 120, 130, 140, 150, 160, 170],
    bodyFatMassKg: [40, 60, 80, 100, 160, 220, 280, 340, 400, 460, 520],
    bmi: [10, 15, 18.5, 21, 22, 25, 30, 35, 40, 45, 50, 55],
    bodyFatPct: [0, 5, 8, 10, 13, 15, 18, 20, 23, 25, 28, 30, 33, 35, 38, 40, 43, 45, 48, 50, 53, 58],
};

/** True when a and b are at most one letter apart (insert, delete or change). */
function oneEditApart(a, b) {
    if (a === b) return true;
    if (Math.abs(a.length - b.length) > 1) return false;
    let i = 0;
    while (i < a.length && i < b.length && a[i] === b[i]) i++;
    if (a.length === b.length) return a.slice(i + 1) === b.slice(i + 1);
    return a.length > b.length ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
}

/**
 * How many letters of `label` the cut text `t` keeps (0 if it isn't that label with its start cut off). The first
 * letter may be junk (the cut edge of a letter: "leight" is "Weight" cut through the W). Long labels (10+ letters)
 * may have one OCR slip ("eletalmosclemass").
 */
function cutMatch(t, label) {
    for (const s of [t, t.slice(1)]) {
        if (s.length < 2) continue;
        if (label.endsWith(s)) return s.length;
        if (label.length >= 10 && s.length >= 8) {
            for (const n of [s.length - 1, s.length, s.length + 1]) {
                if (n <= label.length && oneEditApart(s, label.slice(-n))) return Math.min(s.length, n);
            }
        }
    }
    return 0;
}

/**
 * The field a label at the left edge stands for inside `section`, or null. `rest` is the text after the label
 * on its line and `band` the numbers of the row's tick line, used to confirm a 2-letter remains.
 */
function normalizeCutLabel(text, section, { rest = "", ticks = [] } = {}) {
    const t = letters(text);
    if (t.length < 2 || !section) return null;
    const matched = new Set();
    let field = null;
    let kept = 0;
    for (const [f, labels] of Object.entries(section.rows)) {
        for (const label of labels) {
            const n = cutMatch(t, label);
            if (!n) continue;
            const short = label.length <= 3;
            if (n < 4 && !short) continue;
            matched.add(f);
            if (n > kept) [field, kept] = [f, n];
        }
    }
    for (const label of section.lookalikes) if (cutMatch(t, label) >= 4) matched.add(`lookalike:${label}`);
    if (matched.size !== 1 || !field) return null;
    if (kept >= 4) return field;
    // Two or three letters ("MM", "MI", "BF"): the row itself must say which one.
    if (UNITS[field]?.test(rest)) return field;
    return ticksSay(field, section, ticks) ? field : null;
}

/** True when the tick line has 2+ marks only `field`'s chart has, and none only another row's chart has. */
function ticksSay(field, section, ticks) {
    if (!TICKS[field] || ticks.length === 0) return false;
    const others = Object.keys(section.rows).filter((f) => f !== field && TICKS[f]);
    const only = (f) => TICKS[f].filter((v) => others.concat(field).every((g) => g === f || !TICKS[g].includes(v)));
    // "400" read for "40.0": a lost point counts as the tick it was.
    const seen = (marks) => marks.filter((v) => ticks.some((x) => x === v || x / 10 === v)).length;
    return seen(only(field)) >= 2 && others.every((f) => seen(only(f)) === 0);
}

/** True when some stretch of `t` is `s` give or take one letter. */
function containsNearly(t, s) {
    if (t.includes(s)) return true;
    for (const n of [s.length - 1, s.length, s.length + 1]) {
        for (let i = 0; i + n <= t.length; i++) if (oneEditApart(t.slice(i, i + n), s)) return true;
    }
    return false;
}

/**
 * Which section a header text names, by its longest matching ending (10+ letters; 12+ may have one OCR slip,
 * "Lomposition Analys;s"), or null when two sections match equally.
 */
function sectionHeader(text) {
    const t = letters(text);
    let best = null;
    let bestLen = 0;
    let tie = false;
    for (const name of SECTIONS.map((s) => s.name).concat(SECTION_ENDS)) {
        for (let n = name.length; n >= 10; n--) {
            const tail = name.slice(-n);
            if (t.includes(tail) || (n >= 12 && containsNearly(t, tail))) {
                if (n > bestLen) [best, bestLen, tie] = [name, n, false];
                else if (n === bestLen) tie = true;
                break;
            }
        }
    }
    return tie ? null : best;
}

/** Numbers in a piece of text, without normal ranges ("(41.4~50.6)") or anything in brackets. */
function numbersIn(text) {
    const s = cleanDigits(text)
        .replace(/\(?\s*\d+(?:\.\d+)?\s*[~～-]\s*\d+(?:\.\d+)?\s*\)?/g, " ")
        .replace(/\([^)]*\)/g, " ");
    return (s.match(/\d+(?:\.\d+)?/g) || []).map(Number);
}

/** A value as InBody prints results on its tables and bars: always with a decimal. */
function printedValuesIn(text) {
    const s = cleanDigits(text)
        .replace(/\(?\s*\d+(?:\.\d+)?\s*[~～-]\s*\d+(?:\.\d+)?\s*\)?/g, " ")
        .replace(/\([^)]*\)/g, " ");
    return (s.match(/\d+\.\d+/g) || []).map(Number);
}

/**
 * One OCR pass's lines cut into segments at wide gaps, so the side panel isn't glued onto the tables.
 * @param {{ width: number, lines: Array<{ words: Array<{ text: string, bbox: { x0, y0, x1, y1 } }> }> }} page
 */
function segmentsOf(page) {
    const gap = page.width * 0.08;
    const segments = [];
    for (const line of page.lines || []) {
        let current = null;
        for (const word of line.words || []) {
            const text = String(word.text || "").trim();
            if (!text) continue;
            const { x0, y0, x1, y1 } = word.bbox;
            if (current && x0 - current.x1 > gap) {
                segments.push(current);
                current = null;
            }
            if (!current) current = { words: [], x0, x1, y0, y1 };
            current.words.push({ text, x0, x1 });
            current.x1 = Math.max(current.x1, x1);
            current.y0 = Math.min(current.y0, y0);
            current.y1 = Math.max(current.y1, y1);
        }
        if (current) segments.push(current);
    }
    for (const s of segments) {
        s.text = s.words.map((w) => w.text).join(" ");
        s.yc = (s.y0 + s.y1) / 2;
    }
    return segments.sort((a, b) => a.yc - b.yc || a.x0 - b.x0);
}

/** The words before the first number or bracket (at most 4): where a row's label is. */
function labelPart(segment) {
    const words = [];
    for (const w of segment.words) {
        if (/\d|^\(/.test(w.text) || words.length >= 4) break;
        words.push(w);
    }
    return {
        words,
        text: words.map((w) => w.text).join(" "),
        rest: segment.words.slice(words.length).map((w) => w.text).join(" "),
    };
}

/**
 * The field a left-edge row is, trying its first 1..4 words as the label (OCR adds junk words after short
 * labels: "BF PA | EXECS 200 20 30.0 ..."). Taken only when every prefix that names a field names the same one.
 */
function rowField(segment, section) {
    const { words } = labelPart(segment);
    const fields = new Set();
    for (let n = 1; n <= words.length; n++) {
        const rest = segment.words.slice(n).map((w) => w.text).join(" ");
        const ticks = numbersIn(rest);
        const field = normalizeCutLabel(words.slice(0, n).map((w) => w.text).join(" "), section, {
            rest,
            ticks: ticks.length >= 4 ? ticks : [],
        });
        if (field) fields.add(field);
    }
    return fields.size === 1 ? [...fields][0] : null;
}

/**
 * Weak readings from one whole-page OCR pass: `{ field, v, source }`, source being "cut-label" (a row read through
 * a cut or full label at the left edge) or "column" (the table's Weight column).
 */
function readPage(page) {
    const segments = segmentsOf(page);
    const worded = segments.filter((s) => letters(s.text).length >= 2);
    if (worded.length === 0) return [];
    const leftEdge = Math.min(...worded.map((s) => s.x0));
    const atEdge = (s) => s.x0 <= leftEdge + page.width * 0.05;

    // Sections from the headers on the left half.
    const marks = [];
    for (const s of segments) {
        if (s.x0 > page.width * 0.3) continue;
        const name = sectionHeader(s.text);
        if (name) marks.push({ y: s.yc, section: SECTIONS.find((x) => x.name === name) || null });
    }
    const sectionAt = (y) => {
        let current = null;
        for (const m of marks) if (m.y <= y) current = m.section;
        return current;
    };
    // A table has no tick marks: the first row of 4+ numbers at the left ends it, so when the next header is
    // misread, its bar rows aren't taken for table rows.
    for (const s of segments) {
        if (s.x0 > page.width * 0.3 || numbersIn(s.text).length < 4) continue;
        if (sectionAt(s.yc)?.bars === false) {
            marks.push({ y: s.yc, section: null });
            marks.sort((a, b) => a.y - b.y);
        }
    }
    const sectionEnd = (y) => marks.find((m) => m.y > y)?.y ?? Infinity;

    const readings = [];
    const rows = [];
    for (const [i, s] of segments.entries()) {
        if (!atEdge(s)) continue;
        const section = sectionAt(s.yc);
        if (!section || sectionHeader(s.text)) continue;
        const label = labelPart(s);
        if (letters(label.text).length < 2) continue;
        const field = rowField(s, section);
        rows.push({ i, segment: s, section, field, label, hasTicks: numbersIn(label.rest).length >= 4 });
    }

    for (const [k, row] of rows.entries()) {
        if (!row.field) continue;
        const { segment, section, field, label } = row;
        if (!section.bars) {
            // A table row: its value follows the label on the same line.
            const v = printedValuesIn(label.rest)[0];
            if (v != null) readings.push({ field, v, source: "cut-label" });
            continue;
        }
        // A bar row: the band from this label down to the next row, which is a label of another field or an
        // unreadable label with its own tick marks; its subtitle ("BMI" then "Body Mass Index") and a stray value
        // line at the edge ("BE —— 9.4") stay in the band. Its value is the one decimal number in it that isn't
        // a tick. Line boxes of a tilted photo overlap, so the band is cut at line centres.
        const previous = rows[k - 1];
        if (previous?.field === field && previous.section === section) continue; // the subtitle: already in that band
        let end = sectionEnd(segment.yc);
        for (const next of rows.slice(k + 1)) {
            if (next.section !== section) break;
            if (next.field === field || (!next.field && !next.hasTicks)) continue;
            end = Math.min(end, next.segment.yc);
            break;
        }
        const start = segment.yc - (segment.y1 - segment.y0) / 4;
        const band = segments.filter((s) => s.yc >= start && s.yc < end);
        const tickLines = band.filter((s) => numbersIn(s.text).length >= 4);
        const right = (tickLines.length ? Math.max(...tickLines.map((s) => s.x1)) : segment.x1) + page.width * 0.03;
        const values = [];
        for (const s of band) {
            if (tickLines.includes(s) || s.x1 > right) continue;
            const text = s === segment || atEdge(s) ? labelPart(s).rest : s.text;
            values.push(...printedValuesIn(text));
        }
        if (values.length === 1) readings.push({ field, v: values[0], source: "cut-label" });
    }

    // The body composition table's Weight column: the value is under its header, above the normal range.
    for (const s of segments) {
        const section = sectionAt(s.yc);
        if (section?.name !== "bodycompositionanalysis") continue;
        s.words.forEach((w, j) => {
            if (letters(w.text) !== "weight") return;
            const before = letters(s.words[j - 1]?.text || "");
            const after = letters(s.words[j + 1]?.text || "");
            if (before === "target" || after.startsWith("control") || w.x0 < page.width * 0.3) return;
            const below = segments.filter(
                (x) => x.yc > s.y1 && x.yc < sectionEnd(s.yc) && Math.abs(x.x0 - w.x0) < page.width * 0.04
            );
            for (const x of below) {
                const v = printedValuesIn(x.text)[0];
                if (v != null) {
                    readings.push({ field: "weightKg", v, source: "column" });
                    break;
                }
            }
        });
    }
    return readings;
}

module.exports = { cleanDigits, letters, normalizeCutLabel, sectionHeader, segmentsOf, readPage, SECTIONS };
