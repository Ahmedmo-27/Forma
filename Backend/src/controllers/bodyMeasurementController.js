const measurements = require("../services/coaching/measurements");
const inbodyParser = require("../services/coaching/inbodyParser");
const { fail } = require("./coachingPlanController");
const { detectMimeFromBuffer } = require("../utils/fileMagic");
const { inbodyPrintoutUpload } = require("../middleware/inbodyPrintoutUpload");

/**
 * InBody / body measurements: /api/coaching/measurements (coaching phase C4).
 * Rules live in services/coaching/measurements.js.
 */

/** Multipart field "photo": the printout (photo or PDF) of an entry. */
const uploadPrintoutPhoto = inbodyPrintoutUpload("photo");
/** Multipart field "file": a printout to scan. */
const uploadScanFile = inbodyPrintoutUpload("file");

/** POST /scan — reads an InBody printout (photo or PDF) into a draft for staff to check. Saves nothing. */
const scan = async (req, res) => {
    if (!req.file) return res.status(400).json({ code: "FILE_REQUIRED", message: "Add a photo or PDF of the printout." });
    try {
        res.json(await inbodyParser.parseInbodyScan({ buffer: req.file.scanBuffer || req.file.buffer }));
    } catch (error) {
        if (error instanceof inbodyParser.InbodyParseError) {
            return res.status(error.status).json({ code: error.code, message: error.message });
        }
        return fail(res, error);
    }
};

const create = async (req, res) => {
    try {
        res.status(201).json({ measurement: await measurements.createMeasurement(req.user, req.body) });
    } catch (error) {
        fail(res, error);
    }
};

const listForMember = async (req, res) => {
    try {
        res.json(await measurements.listForMember(req.user, req.params.memberId));
    } catch (error) {
        fail(res, error);
    }
};

const update = async (req, res) => {
    try {
        res.json({ measurement: await measurements.updateMeasurement(req.user, req.params.id, req.body) });
    } catch (error) {
        fail(res, error);
    }
};

const remove = async (req, res) => {
    try {
        res.json(await measurements.deleteMeasurement(req.user, req.params.id));
    } catch (error) {
        fail(res, error);
    }
};

const addPhoto = async (req, res) => {
    try {
        res.json({ measurement: await measurements.setPhoto(req.user, req.params.id, req.file) });
    } catch (error) {
        fail(res, error);
    }
};

const removePhoto = async (req, res) => {
    try {
        res.json({ measurement: await measurements.removePhoto(req.user, req.params.id) });
    } catch (error) {
        fail(res, error);
    }
};

const servePhoto = async (req, res) => {
    try {
        const obj = await measurements.readPhoto(req.user, req.params.id);
        const mime = detectMimeFromBuffer(obj.buffer);
        // Images, or a PDF the member scanned in the app.
        if (!mime || !(mime.startsWith("image/") || mime === "application/pdf") || mime === "image/svg+xml") {
            return res.status(404).json({ message: "No photo for this measurement" });
        }
        res.setHeader("Content-Type", mime);
        res.setHeader("X-Content-Type-Options", "nosniff");
        res.setHeader("Cache-Control", "private, max-age=3600");
        return res.send(obj.buffer);
    } catch (error) {
        return fail(res, error);
    }
};

module.exports = { uploadPrintoutPhoto, uploadScanFile, scan, create, listForMember, update, remove, addPhoto, removePhoto, servePhoto };
