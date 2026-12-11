import { describe, it, expect } from "vitest";
import { createRequire } from "module";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const require = createRequire(import.meta.url);
const { normalizeCutLabel, sectionHeader, readPage, SECTIONS } = require("../services/coaching/inbodyNormalize");
const { parseInbodyText } = require("../services/coaching/inbodyParser");

const NOW = new Date("2026-12-11T10:00:00Z");
const section = (name) => SECTIONS.find((s) => s.name === name);
const BODY = section("bodycompositionanalysis");
const MUSCLE = section("musclefatanalysis");
const OBESITY = section("obesityanalysis");

/** A page of OCR lines: each line is [[text, x], ...], 40px apart. */
function page(lines, width = 2000) {
    return {
        width,
        height: lines.length * 40 + 40,
        lines: lines.map((words, i) => ({
            words: words.map(([text, x]) => ({ text, bbox: { x0: x, x1: x + text.length * 18, y0: 20 + i * 40, y1: 50 + i * 40 } })),
        })),
    };
}

describe("normalizeCutLabel: which field a label cut by the photo's edge is", () => {
    it("reads labels whose start the photo cut off, within their section", () => {
        expect(normalizeCutLabel("leight", MUSCLE)).toBe("weightKg"); // "Weight" cut through the W
        expect(normalizeCutLabel("eletal Moscle Mass", MUSCLE)).toBe("skeletalMuscleMassKg"); // one OCR slip
        expect(normalizeCutLabel("dy FatMass", MUSCLE)).toBe("bodyFatMassKg");
        expect(normalizeCutLabel("inerals", BODY)).toBe("mineralKg");
        expect(normalizeCutLabel("rotein", BODY)).toBe("proteinKg");
        expect(normalizeCutLabel("dy Mass Index", OBESITY)).toBe("bmi");
    });

    it("refuses a cut label outside a known section", () => {
        expect(normalizeCutLabel("leight", null)).toBeNull();
    });

    it("refuses a row of another section", () => {
        expect(normalizeCutLabel("leight", OBESITY)).toBeNull();
        expect(normalizeCutLabel("inerals", MUSCLE)).toBeNull();
        expect(normalizeCutLabel("MM", OBESITY, { rest: "(kg)" })).toBeNull();
    });

    it("needs the unit or the tick marks to take 2 letters for SMM / BMI / PBF", () => {
        expect(normalizeCutLabel("MM", MUSCLE)).toBeNull();
        expect(normalizeCutLabel("MM", MUSCLE, { rest: "(kg) 70 80 90" })).toBe("skeletalMuscleMassKg");
        expect(normalizeCutLabel("MI", OBESITY, { rest: "(kg/m2)" })).toBe("bmi");
        expect(normalizeCutLabel("BF", OBESITY)).toBeNull();
        // PBF's chart has 0, 5, 20, 38 ...; BMI's has 18.5, 22, 55: these ticks can only be PBF's.
        expect(normalizeCutLabel("BF", OBESITY, { ticks: [200, 20, 30, 380, 400, 44, 500] })).toBe("bodyFatPct");
        // Ticks that fit BMI's chart too: not enough.
        expect(normalizeCutLabel("BF", OBESITY, { ticks: [10, 15, 18.5, 22, 25, 30] })).toBeNull();
    });

    it("doesn't take a look-alike for a row", () => {
        expect(normalizeCutLabel("ean Mass", BODY)).toBeNull(); // Soft Lean Mass
        expect(normalizeCutLabel("t Free Mass", BODY)).toBeNull(); // Fat Free Mass
        expect(normalizeCutLabel("et Weight", MUSCLE)).toBeNull(); // Target Weight
        expect(normalizeCutLabel("ass", BODY)).toBeNull(); // too little left to tell
        expect(normalizeCutLabel("BE", OBESITY, { rest: "(%)" })).toBeNull(); // letters are never guessed
    });
});

describe("sectionHeader", () => {
    it("knows cut and misread headers, and the ones that end a section", () => {
        expect(sectionHeader("Tuscle-Fat Analysis")).toBe("musclefatanalysis");
        expect(sectionHeader(")besity Analysis")).toBe("obesityanalysis");
        expect(sectionHeader("2CY L0mposition Analys;s")).toBe("bodycompositionanalysis");
        expect(sectionHeader("ental Lean Analysis")).toBe("segmentalleananalysis");
        expect(sectionHeader("Obesity Evaluation")).toBeNull();
        expect(sectionHeader("Analysis")).toBeNull();
    });
});

describe("readPage", () => {
    it("reads a bar row's value from under its ticks, and leaves the side panel alone", () => {
        const r = readPage(
            page([
                [[")besity Analysis", 74]],
                [["Mi", 87], ["(kg/m2)", 213], ["10.0", 354], ["15.0", 440], ["18.5", 527], ["22.0", 609], ["30.0", 773], ["Chest", 1329], ["106.2", 1590]],
                [["dy", 80], ["Mass", 116], ["Index", 164], ["24.1", 704]],
                [["BF", 90], ["(%)", 268], ["0.0", 354], ["5.0", 440], ["10.0", 527], ["20.0", 609], ["Hip", 1328], ["99.3", 1604]],
                [["BE", 99], ["mmm", 377], ["9.4", 575], ["Right", 1324], ["Arm", 1398], ["33.8", 1604]],
                [["ental", 190], ["Lean", 296], ["Analysis", 407]],
            ])
        );
        expect(r).toEqual([
            { field: "bmi", v: 24.1, source: "cut-label" },
            { field: "bodyFatPct", v: 9.4, source: "cut-label" },
        ]);
    });

    it("reads nothing without a section header: a cut label alone isn't enough", () => {
        expect(readPage(page([[["leight", 57], ["(kg)", 300], ["80.6", 900]]]))).toEqual([]);
    });

    it("reads the table's Weight column, but not Target Weight", () => {
        const r = readPage(
            page([
                [["ody", 28], ["Composition", 120], ["Analysis", 400]],
                [["ta", 28], ["Body", 74], ["Water", 132], ["Weight", 1142], ["Target", 1351], ["Weight", 1432], ["79.0", 1644]],
                [["80.6", 1146]],
            ])
        );
        expect(r).toEqual([{ field: "weightKg", v: 80.6, source: "column" }]);
    });
});

describe("the consistency gate on weak readings", () => {
    const TABLE = "Total Body Water (L) 53.7\nProtein (kg) 14.6\nBody Fat Mass (kg) 7.6\nWeight (kg) 80.6";
    const weak = (field, v, pass = 0) => ({ field, v, pass, source: "cut-label" });

    it("refuses a misread that the sheet's arithmetic contradicts, even inside the normal range", () => {
        // 53.7 + 14.6 + 3.88 + 7.6 = 79.8, not 80.6: the 3.88 is a misread of 4.68.
        expect(parseInbodyText(TABLE, NOW, [weak("mineralKg", 3.88)]).values.mineralKg).toBeNull();
        expect(parseInbodyText(TABLE, NOW, [weak("mineralKg", 4.68)]).values.mineralKg).toBe(4.7);
    });

    it("never fills weight from Target Weight, but checks a weak weight against it", () => {
        const text = "Target Weight 80.6 kg\nWeight Control 0.0 kg";
        expect(parseInbodyText(text, NOW).values.weightKg).toBeNull();
        expect(parseInbodyText(text, NOW, [weak("weightKg", 80.6)]).values.weightKg).toBe(80.6);
        expect(parseInbodyText(text, NOW, [weak("weightKg", 86.0)]).values.weightKg).toBeNull();
        // A negative weight control keeps its sign: target 79.6 = 80.6 - 1.0.
        expect(parseInbodyText("Target Weight 79.6\nWeight Control -1.0 kg", NOW, [weak("weightKg", 80.6)]).values.weightKg).toBe(80.6);
    });

    it("chains: a value accepted from one check helps check the next", () => {
        const text = "Target Weight 80.6\nWeight Control 0.0\nFat Free Mass 73.0 kg";
        const r = parseInbodyText(text, NOW, [weak("bodyFatPct", 9.4), weak("bodyFatMassKg", 7.6), weak("weightKg", 80.6)]);
        expect(r.values).toMatchObject({ weightKg: 80.6, bodyFatMassKg: 7.6, bodyFatPct: 9.4 });
        expect(r.unsure).toEqual([]);
    });

    it("leaves a value no rule can check empty, even when both OCR passes read it", () => {
        expect(parseInbodyText("", NOW, [weak("bmi", 24.1, 0)]).values.bmi).toBeNull();
        expect(parseInbodyText("", NOW, [weak("bmi", 24.1, 0), weak("bmi", 24.1, 1)]).values.bmi).toBeNull();
        // With a height on the sheet, BMI can be checked: 80.6 / 1.83² = 24.1.
        const r = parseInbodyText("Height 183cm\nWeight (kg) 80.6", NOW, [weak("bmi", 24.1)]);
        expect(r.values.bmi).toBe(24.1);
        expect(parseInbodyText("Height 183cm\nWeight (kg) 80.6", NOW, [weak("bmi", 21.4)]).values.bmi).toBeNull();
    });

    it("ends a table at the first tick row, so a misread header doesn't make bar rows table rows", () => {
        const r = readPage(
            page([
                [["ody", 28], ["Composition", 120], ["Analysis", 400]],
                [["dy", 42], ["FatMass", 93], ["(kg)", 227], ["7.6", 375]],
                [["Tuscle-F", 50]],
                [["dy", 79], ["FatMass", 120], ["(kg)", 230], ["40", 348], ["60", 436], ["80", 527], ["100", 604], ["16.8", 700]],
            ])
        );
        expect(r).toEqual([{ field: "bodyFatMassKg", v: 7.6, source: "cut-label" }]);
    });

    it("never replaces a labelled reading", () => {
        expect(parseInbodyText("Weight (kg) 80.6", NOW, [weak("weightKg", 86.0), weak("weightKg", 86.0, 1)]).values.weightKg).toBe(80.6);
    });
});

// The word boxes tesseract gave for the real photo (fixtures/inbody), so this runs without OCR.
describe("the real photo's OCR output", () => {
    const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures/inbody");
    const { text, pages } = JSON.parse(fs.readFileSync(path.join(dir, "inbody370-phone-photo.ocr.json"), "utf8"));

    it("reads the cut rows and the weight column, each with the printed value", () => {
        const weak = pages.flatMap((p, pass) => readPage(p).map((r) => ({ ...r, pass })));
        const printed = { weightKg: 80.6, bodyFatMassKg: 7.6, bmi: 24.1, bodyFatPct: 9.4, skeletalMuscleMassKg: 42, mineralKg: 4.68 };
        for (const r of weak) expect([r.field, r.v]).toEqual([r.field, printed[r.field]]);
        const r = parseInbodyText(text, NOW, weak);
        expect(r.values).toEqual({
            weightKg: 80.6,
            skeletalMuscleMassKg: 42,
            bodyFatMassKg: 7.6,
            bodyFatPct: 9.4,
            bmi: null, // read, but no height on the sheet to check it with
            visceralFatLevel: 2,
            bmrKcal: 1947,
            totalBodyWaterL: null,
            proteinKg: null,
            mineralKg: null,
            inbodyScore: 90,
        });
    });
});
