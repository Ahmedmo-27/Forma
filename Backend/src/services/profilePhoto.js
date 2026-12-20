/**
 * Account pictures in R2 (staff `User.photo`, a member's own `Member.appPhoto`).
 * The new file is written first and its key saved; only then is the old file deleted, so a failed save loses nothing.
 */
const storageService = require("./storageService");
const logger = require("../utils/logger");

function notFound() {
    const err = new Error("Account not found");
    err.statusCode = 404;
    return err;
}

/** deleteFile answers false instead of throwing; the account no longer points at the file, so report what was left behind. */
async function deletePhotoFile(tenantId, key) {
    if (await storageService.deleteFile(String(tenantId), key)) return;
    logger.error("storage", "Old profile picture was not deleted from storage", { tenantId: String(tenantId), key });
}

/** Stores `file` as the picture in `field` of the one document matching `filter`. Returns the new key. */
async function replacePhoto({ model, filter, field, tenantId, file }) {
    if (!file) {
        const err = new Error("Choose a picture to upload.");
        err.statusCode = 400;
        throw err;
    }
    const key = await storageService.persistUpload(String(tenantId), file);
    let before;
    try {
        // new: false hands back the old key in the same write, so two quick uploads can't leave a file behind.
        before = await model.findOneAndUpdate(filter, { $set: { [field]: key } }, { new: false }).select(field).lean().exec();
    } catch (error) {
        await deletePhotoFile(tenantId, key);
        throw error;
    }
    if (!before) {
        await deletePhotoFile(tenantId, key);
        throw notFound();
    }
    if (before[field] && before[field] !== key) await deletePhotoFile(tenantId, before[field]);
    return key;
}

/** Clears the picture in `field` and deletes its file. Returns whether there was one. */
async function removePhoto({ model, filter, field, tenantId }) {
    const before = await model.findOneAndUpdate(filter, { $set: { [field]: null } }, { new: false }).select(field).lean().exec();
    if (!before) throw notFound();
    if (!before[field]) return false;
    await deletePhotoFile(tenantId, before[field]);
    return true;
}

/** The staff member whose picture `filename` is, if the viewer's gym is one they work at; otherwise null. */
async function staffPhotoOwner(filename, viewerTenantId) {
    const User = require("../models/User");
    const { runAsPlatform } = require("../context/tenantContext");
    const { hasActiveMembership } = require("../utils/staffMembership");
    const owner = await runAsPlatform(
        () => User.findOne({ photo: filename }).select("tenantId role memberships").lean(),
        { reason: "staff photo read" }
    );
    return owner && hasActiveMembership(owner, viewerTenantId) ? owner : null;
}

module.exports = { replacePhoto, removePhoto, staffPhotoOwner };
