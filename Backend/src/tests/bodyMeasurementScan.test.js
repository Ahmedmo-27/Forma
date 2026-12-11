import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createRequire } from "module";
import { PDFDocument, StandardFonts } from "pdf-lib";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const require = createRequire(import.meta.url);
const express = require("express");
const { uploadScanFile, scan } = require("../controllers/bodyMeasurementController");
const { closeOcr } = require("../services/coaching/inbodyParser");

// POST /api/coaching/measurements/scan without the auth and feature gates (those are the router's): the upload
// pipeline (extension filter, PDF sanitising) and the parser, end to end over HTTP.
let server;
let url;
beforeAll(async () => {
    const app = express();
    app.post("/scan", uploadScanFile, scan);
    await new Promise((resolve) => {
        server = app.listen(0, resolve);
    });
    url = `http://127.0.0.1:${server.address().port}/scan`;
});
afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
    await closeOcr();
});

function post(bytes, filename) {
    const form = new FormData();
    if (bytes) form.append("file", new Blob([bytes]), filename);
    return fetch(url, { method: "POST", body: form });
}

describe("staff InBody scan endpoint", () => {
    it("reads an InBody PDF export after the upload pipeline sanitised it", async () => {
        const doc = await PDFDocument.create();
        const page = doc.addPage([595, 842]);
        const font = await doc.embedFont(StandardFonts.Helvetica);
        ["Weight 79.8 kg (61.6 ~ 83.4)", "Skeletal Muscle Mass 35.2 kg", "Percent Body Fat 22.4 %", "InBody Score 80/100 Points"].forEach(
            (t, i) => page.drawText(t, { x: 40, y: 800 - i * 22, size: 12, font })
        );
        const res = await post(await doc.save(), "inbody.pdf");
        expect(res.status).toBe(200);
        const body = await res.json();
        expect(body.values).toMatchObject({ weightKg: 79.8, skeletalMuscleMassKg: 35.2, bodyFatPct: 22.4, inbodyScore: 80 });
    }, 60000);

    // The upload pipeline re-encodes photos for storage; the scan must read the photo as uploaded, or the OCR
    // loses small print (body fat mass and body fat % on this one).
    it("scans a phone photo as uploaded, not the re-encoded copy", async () => {
        const photo = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures/inbody/inbody370-phone-photo.jpg");
        const res = await post(fs.readFileSync(photo), "printout.jpg");
        expect(res.status).toBe(200);
        const { values } = await res.json();
        expect(values).toMatchObject({ weightKg: 80.6, bodyFatMassKg: 7.6, bodyFatPct: 9.4 });
    }, 60000);

    it("refuses a file that is neither an image nor a PDF", async () => {
        const res = await post(Buffer.from("hello"), "notes.txt");
        expect(res.status).toBe(400);
    });

    it("asks for a file when none is sent", async () => {
        const res = await post(null);
        expect(res.status).toBe(400);
        expect((await res.json()).code).toBe("FILE_REQUIRED");
    });
});
