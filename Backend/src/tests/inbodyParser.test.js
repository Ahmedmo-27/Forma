import { describe, it, expect, afterAll } from "vitest";
import { createRequire } from "module";
import sharp from "sharp";
import { PDFDocument, StandardFonts } from "pdf-lib";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const require = createRequire(import.meta.url);
const { parseInbodyScan, parseInbodyText, closeOcr, FIELDS } = require("../services/coaching/inbodyParser");

const NOW = new Date("2026-12-11T10:00:00Z");

// The text tesseract returns for an InBody 270 sheet (body composition table, bar charts, side panel).
const SHEET = `InBody270
ID 9006 Height 178cm Age 31 Gender Male Test Date / Time 2026.12.01 18:42
Body Composition Analysis
Total Body Water (L) 46.2 (40.1 ~ 49.1)
Protein (kg) 12.4 (10.7 ~ 13.1)
Minerals (kg) 4.12 (3.71 ~ 4.53)
Body Fat Mass (kg) 18.4 (8.8 ~ 17.6)
Weight (kg) 82.4 (61.6 ~ 83.4)
Muscle-Fat Analysis
Weight (kg) 55 70 85 100 115 130 145 160 175 190 205 % 82.4
SMM (kg) 70 80 90 100 110 120 130 140 150 160 170 % 36.1
Body Fat Mass (kg) 40 60 80 100 160 220 280 340 400 460 520 % 18.4
Obesity Analysis
BMI (kg/m2) 10.0 15.0 18.5 21.0 25.0 30.0 35.0 40.0 45.0 50.0 55.0 26.0
PBF (%) 8.0 13.0 18.0 23.0 28.0 33.0 38.0 43.0 48.0 53.0 58.0 22.3
Weight Control -1.0 kg  Fat Control -4.8 kg  Fat Free Mass 64.0 kg
InBody Score 78/100 Points
Visceral Fat Level Level 8
Basal Metabolic Rate 1750 kcal`;

const EXPECTED = {
    weightKg: 82.4,
    skeletalMuscleMassKg: 36.1,
    bodyFatMassKg: 18.4,
    bodyFatPct: 22.3,
    bmi: 26,
    visceralFatLevel: 8,
    bmrKcal: 1750,
    totalBodyWaterL: 46.2,
    proteinKg: 12.4,
    mineralKg: 4.1,
    inbodyScore: 78,
};

// A real phone photo of an InBody 370S sheet, and what is printed on it.
const PHOTO = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures/inbody/inbody370-phone-photo.jpg");
const PHOTO_PRINTED = {
    weightKg: 80.6,
    skeletalMuscleMassKg: 42,
    bodyFatMassKg: 7.6,
    bodyFatPct: 9.4,
    bmi: 24.1,
    visceralFatLevel: 2,
    bmrKcal: 1947,
    totalBodyWaterL: 53.7,
    proteinKg: 14.6,
    mineralKg: 4.7, // printed 4.68, kept to one decimal like the forms
    inbodyScore: 90,
};

async function sheetImage(lines) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="${40 + lines.length * 30}">
<rect width="100%" height="100%" fill="#fff"/>${lines
        .map((t, i) => `<text x="30" y="${40 + i * 30}" font-family="Arial" font-size="16">${t.replace(/</g, "&lt;")}</text>`)
        .join("")}</svg>`;
    return sharp(Buffer.from(svg)).png().toBuffer();
}

describe("parseInbodyText", () => {
    it("reads every result from a sheet, skipping ranges, bar ticks and look-alike labels", () => {
        const r = parseInbodyText(SHEET, NOW);
        expect(r.values).toEqual(EXPECTED);
        expect(r.measuredOn).toBe("2026-12-01");
        expect(r.found).toHaveLength(FIELDS.length);
        expect(r.dropped).toEqual([]);
        expect(r.unsure).toEqual([]);
    });

    it("cuts a two-column line at each label", () => {
        const r = parseInbodyText("Weight 79.8 kg   Skeletal Muscle Mass 35.2 kg   Percent Body Fat 22.4 %", NOW);
        expect(r.values).toMatchObject({ weightKg: 79.8, skeletalMuscleMassKg: 35.2, bodyFatPct: 22.4 });
    });

    it("fixes OCR slips inside numbers: letter O, letter l, comma decimals", () => {
        const r = parseInbodyText("Weight (kg) 8O.4\nBody Fat Mass 1l.2\nBMI 25,1", NOW);
        expect(r.values).toMatchObject({ weightKg: 80.4, bodyFatMassKg: 11.2, bmi: 25.1 });
    });

    it("puts a lost decimal point back and flags the field for a careful check", () => {
        const r = parseInbodyText("PBF (%) 8.0 13.0 18.0 23.0 28.0 33.0 38.0 223\nBMI (kg/m2) 10.0 15.0 18.5 21.0 25.0 26 0", NOW);
        expect(r.values.bodyFatPct).toBe(22.3);
        expect(r.values.bmi).toBe(26);
        expect(r.unsure.sort()).toEqual(["bmi", "bodyFatPct"]);
    });

    it("flags a field when two readings disagree, keeping the more frequent one", () => {
        const r = parseInbodyText("Weight 82.4\nWeight 82.4\nWeight 87.4", NOW);
        expect(r.values.weightKg).toBe(82.4);
        expect(r.unsure).toEqual(["weightKg"]);
    });

    it("leaves a value that can't be right empty and says so", () => {
        const r = parseInbodyText("Visceral Fat Level 95\nWeight 81.0", NOW);
        expect(r.values.visceralFatLevel).toBeNull();
        expect(r.dropped).toEqual(["visceralFatLevel"]);
    });

    it("converts pounds to kg", () => {
        expect(parseInbodyText("Weight (lb) 181.6", NOW).values.weightKg).toBe(82.4);
    });

    it("joins the gap InBody's font prints after a decimal point, and its 0 and 1 misreads", () => {
        const r = parseInbodyText("Weight (kg) 80. 6\nSkeletal Muscle Mass 42. ()kg\nBMI (kg/m2) 24. |", NOW);
        expect(r.values).toMatchObject({ weightKg: 80.6, skeletalMuscleMassKg: 42, bmi: 24.1 });
    });

    it("reads nothing from the evaluation check boxes, and never a 0", () => {
        const r = parseInbodyText("PBF M Normal 0 lightly Over\nPercent Body Fat 0", NOW);
        expect(r.values.bodyFatPct).toBeNull();
    });

    it("doesn't take bone mineral content for minerals, even when OCR drops 'Bone'", () => {
        const r = parseInbodyText("Bone Mineral Content 3.84 kg\nPe Mineral Content 368\nMinerals (kg) 4.68 (3.83~4.69)", NOW);
        expect(r.values.mineralKg).toBe(4.7);
        expect(r.unsure).not.toContain("mineralKg");
    });

    it("finds the score and visceral level by their shape when the label is on another line", () => {
        const r = parseInbodyText("InBodyScore———\n9 0/100 Points\nVisceral FatLevel —\nLow 10 High\nLevel 2", NOW);
        expect(r.values).toMatchObject({ inbodyScore: 90, visceralFatLevel: 2 });
        expect(r.unsure).toEqual(["inbodyScore"]); // "9 0" was split by the OCR: the member checks it
    });

    it("reads OCR-mangled small print labels", () => {
        expect(parseInbodyText("BasaMeaboicRate 1947 kcal ( 1702~1998)", NOW).values.bmrKcal).toBe(1947);
    });

    it("ignores a future, too old or day-first date", () => {
        expect(parseInbodyText("Weight 80 Test Date 2027.03.01", NOW).measuredOn).toBeNull();
        expect(parseInbodyText("Weight 80 Test Date 2024.01.01", NOW).measuredOn).toBeNull();
        expect(parseInbodyText("Weight 80 Test Date 01.12.2026", NOW).measuredOn).toBeNull();
    });
});

describe("parseInbodyScan", () => {
    afterAll(() => closeOcr());

    it("refuses a file that is neither an image nor a PDF", async () => {
        await expect(parseInbodyScan({ buffer: Buffer.from("hello world"), now: NOW })).rejects.toMatchObject({
            status: 400,
            code: "INBODY_FILE_TYPE",
        });
    });

    it("says so when nothing on the page is an InBody result", async () => {
        const png = await sheetImage(["a"]);
        await expect(parseInbodyScan({ buffer: png, readText: async () => "Grocery list: milk, eggs", now: NOW })).rejects.toMatchObject({
            status: 422,
            code: "INBODY_NOT_A_REPORT",
        });
    });

    it("turns a reader failure into a readable 422", async () => {
        const png = await sheetImage(["a"]);
        await expect(parseInbodyScan({ buffer: png, readText: async () => { throw new Error("boom"); }, now: NOW })).rejects.toMatchObject({
            code: "INBODY_UNREADABLE",
        });
    });

    it("reads a PDF's text layer without OCR", async () => {
        const doc = await PDFDocument.create();
        const page = doc.addPage([595, 842]);
        const font = await doc.embedFont(StandardFonts.Helvetica);
        ["InBody570  Test Date 2026.11.20", "Weight 79.8 kg (61.6 ~ 83.4)", "Percent Body Fat 22.4 %", "InBody Score 80/100 Points"].forEach((t, i) =>
            page.drawText(t, { x: 40, y: 800 - i * 22, size: 12, font })
        );
        const r = await parseInbodyScan({ buffer: Buffer.from(await doc.save()), now: NOW });
        expect(r.values).toMatchObject({ weightKg: 79.8, bodyFatPct: 22.4, inbodyScore: 80 });
        expect(r.measuredOn).toBe("2026-11-20");
    });

    it("OCRs a photo of the printout on this server", async () => {
        const png = await sheetImage(SHEET.split("\n"));
        const r = await parseInbodyScan({ buffer: png, now: NOW });
        expect(r.values).toEqual(EXPECTED);
    }, 30000);

    // A hand-held photo: every number read must be the printed one. Fields the OCR can't make out stay empty for the
    // member to type; a wrong number would be worse than none.
    it("reads a real phone photo of an InBody sheet without a wrong number", async () => {
        const r = await parseInbodyScan({ buffer: fs.readFileSync(PHOTO), now: NOW });
        for (const field of FIELDS) {
            if (r.values[field] != null) expect([field, r.values[field]]).toEqual([field, PHOTO_PRINTED[field]]);
        }
        expect(r.found.length).toBeGreaterThanOrEqual(5); // 7 today; OCR builds vary a little
        expect(r.measuredOn).toBeNull(); // the sheet's dates are day-first
    }, 60000);
});
