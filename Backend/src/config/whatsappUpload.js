const multer = require("multer");
const { AppError } = require("../utils/errors");
const { getTenantContext, runWithTenant } = require("../context/tenantContext");

/** WhatsApp allows ~16 MB for many media types; keep one ceiling for inbox attach. */
const MAX_INBOX_MEDIA_BYTES = 16 * 1024 * 1024;

function createUploader(fieldName, maxBytes = MAX_INBOX_MEDIA_BYTES) {
    const upload = multer({
        storage: multer.memoryStorage(),
        limits: { fileSize: maxBytes },
    });

    return function uploadMiddleware(req, res, next) {
        // Multer finishes the file on a later tick, after the request has left
        // the tenant context. Capture it now and restore it before the controller runs.
        const tenant = getTenantContext();
        upload.single(fieldName)(req, res, (err) => {
            const proceed = () => {
                if (err?.name === "MulterError" && err.code === "LIMIT_FILE_SIZE") {
                    return next(new AppError(
                        "UPLOAD_FILE_TOO_LARGE",
                        `File too large. Maximum size is ${Math.round(maxBytes / (1024 * 1024))} MB.`
                    ));
                }
                if (err) return next(err);
                next();
            };
            if (tenant?.tenantId) return runWithTenant(tenant, proceed);
            return proceed();
        });
    };
}

const uploadWhatsAppImage = createUploader("image");
const uploadWhatsAppDocument = createUploader("document");
const uploadWhatsAppAudio = createUploader("audio");

module.exports = {
    uploadWhatsAppImage,
    uploadWhatsAppDocument,
    uploadWhatsAppAudio,
    MAX_INBOX_MEDIA_BYTES,
};
