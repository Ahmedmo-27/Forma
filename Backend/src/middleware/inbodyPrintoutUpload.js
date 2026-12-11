const path = require("path");
const crypto = require("crypto");
const multer = require("multer");
const { prepareUpload, assertSafeFilename, INTAKE_MAX_BYTES } = require("../utils/prepareUpload");
const { getTenantContext, runWithTenant } = require("../context/tenantContext");

/**
 * Upload of an InBody printout (photo or the PDF the InBody software exports), for staff and the member app.
 * Stored as "inb-<random>.<ext>": a photo re-encoded, a PDF sanitised (prepareUpload).
 *
 * `req.file.scanBuffer` keeps the bytes as uploaded, for the InBody parser only: re-encoding recompresses a photo
 * and the OCR then misses small print. It is set only after prepareUpload accepted the file as a real image or
 * PDF, and is never stored.
 */

const PHOTO_EXT = new Set([".jpeg", ".jpg", ".png", ".webp"]);
const PRINTOUT_EXT = new Set([...PHOTO_EXT, ".pdf"]);

const printoutUpload = multer({
    storage: multer.memoryStorage(),
    fileFilter: (_req, file, cb) => {
        try {
            assertSafeFilename(file.originalname);
            const ext = path.extname(path.basename(String(file.originalname || "").replace(/\\/g, "/"))).toLowerCase();
            if (!PRINTOUT_EXT.has(ext)) return cb(new Error("The printout must be a jpeg, png or webp image, or a PDF"));
            return cb(null, true);
        } catch (err) {
            return cb(err);
        }
    },
    limits: { fileSize: INTAKE_MAX_BYTES },
});

function uploadError(err, res) {
    if (err?.name === "MulterError" && err.code === "LIMIT_FILE_SIZE") {
        return res.status(413).json({ message: "File too large. Maximum size is 15 MB." });
    }
    return res.status(Number(err?.statusCode) || 400).json({ message: err?.message || "Invalid file upload" });
}

/** Multipart printout in `field`. Keeps the tenant context across multer's callback. */
const inbodyPrintoutUpload = (field) => (req, res, next) => {
    const tenant = getTenantContext();
    printoutUpload.single(field)(req, res, (err) => {
        const proceed = () => {
            if (err) return uploadError(err, res);
            if (!req.file) return next();
            const ext = path.extname(String(req.file.originalname || "")).toLowerCase();
            req.file.filename = `inb-${crypto.randomBytes(16).toString("hex")}${PRINTOUT_EXT.has(ext) ? ext : ""}`;
            const original = req.file.buffer;
            return prepareUpload(req.file, ext === ".pdf" ? "document" : "photo")
                .then(() => {
                    req.file.scanBuffer = original;
                    next();
                })
                .catch((error) => uploadError(error, res));
        };
        if (tenant?.tenantId) return runWithTenant(tenant, proceed);
        return proceed();
    });
};

module.exports = { inbodyPrintoutUpload };
