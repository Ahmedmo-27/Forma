/**
 * Branch photo gallery: staff upload photos per branch; the member app shows the
 * visible photos of the branches the owner picked (settings.memberApp.gallery).
 */
const mongoose = require("mongoose");
const GalleryPhoto = require("../../models/GalleryPhoto");
const Location = require("../../models/Location");
const storageService = require("../storageService");
const { signedImageUrl } = require("../../utils/signedImage");

/** Photos one branch may hold. */
const MAX_PER_BRANCH = 30;

class GalleryError extends Error {
    constructor(status, code, message) {
        super(message);
        this.status = status;
        this.code = code;
    }
}

async function photoView(tenantId, p) {
    return {
        id: String(p._id),
        locationId: String(p.locationId),
        hidden: p.hidden === true,
        url: await signedImageUrl(tenantId, p.key),
        createdAt: p.createdAt,
    };
}

/** Every photo, hidden ones too, oldest first per branch (dashboard). */
async function listForStaff(tenantId) {
    const photos = await GalleryPhoto.find({}).sort({ createdAt: 1 }).lean().exec();
    return Promise.all(photos.map((p) => photoView(tenantId, p)));
}

async function addPhoto(user, locationId, file) {
    if (!file) throw new GalleryError(400, "FILE_REQUIRED", "Choose a picture to upload.");
    if (!mongoose.isValidObjectId(locationId)) throw new GalleryError(400, "BRANCH_REQUIRED", "Choose a branch.");
    const branch = await Location.findById(locationId).select("_id").lean().exec();
    if (!branch) throw new GalleryError(404, "BRANCH_NOT_FOUND", "Branch not found.");
    if ((await GalleryPhoto.countDocuments({ locationId })) >= MAX_PER_BRANCH) {
        throw new GalleryError(400, "GALLERY_FULL", `A branch can hold up to ${MAX_PER_BRANCH} photos. Delete one first.`);
    }
    const tenantId = String(user.tenantId);
    const key = await storageService.persistUpload(tenantId, file);
    try {
        const photo = await GalleryPhoto.create({ locationId, key, createdBy: user.id });
        return photoView(tenantId, photo.toObject());
    } catch (error) {
        await storageService.deleteFile(tenantId, key).catch(() => {});
        throw error;
    }
}

async function setHidden(tenantId, id, hidden) {
    if (!mongoose.isValidObjectId(id)) throw new GalleryError(404, "NOT_FOUND", "Photo not found.");
    const photo = await GalleryPhoto.findByIdAndUpdate(id, { $set: { hidden: hidden === true } }, { new: true }).lean().exec();
    if (!photo) throw new GalleryError(404, "NOT_FOUND", "Photo not found.");
    return photoView(tenantId, photo);
}

async function removePhoto(tenantId, id) {
    if (!mongoose.isValidObjectId(id)) throw new GalleryError(404, "NOT_FOUND", "Photo not found.");
    const photo = await GalleryPhoto.findByIdAndDelete(id).lean().exec();
    if (!photo) throw new GalleryError(404, "NOT_FOUND", "Photo not found.");
    await storageService.deleteFile(String(tenantId), photo.key).catch(() => {});
}

/**
 * What a member sees: the picked branches (in the owner's order) that have visible
 * photos. `enabled: false` when the owner turned the Gallery off.
 */
async function memberGallery(tenant) {
    const settings = tenant?.settings?.memberApp?.gallery || {};
    const ids = (settings.locationIds || []).map(String);
    if (settings.enabled !== true || !ids.length) return { enabled: settings.enabled === true, branches: [] };
    const [branches, photos] = await Promise.all([
        Location.find({ _id: { $in: ids } }).select("name").lean().exec(),
        GalleryPhoto.find({ locationId: { $in: ids }, hidden: { $ne: true } }).sort({ createdAt: 1 }).lean().exec(),
    ]);
    const names = new Map(branches.map((b) => [String(b._id), b.name || ""]));
    const out = [];
    for (const id of ids) {
        if (!names.has(id)) continue;
        const mine = photos.filter((p) => String(p.locationId) === id);
        if (!mine.length) continue;
        const urls = await Promise.all(mine.map((p) => signedImageUrl(tenant._id, p.key)));
        out.push({
            id,
            name: names.get(id),
            photos: mine.map((p, i) => ({ id: String(p._id), url: urls[i] })).filter((p) => p.url),
        });
    }
    return { enabled: true, branches: out.filter((b) => b.photos.length) };
}

module.exports = { listForStaff, addPhoto, setHidden, removePhoto, memberGallery, GalleryError, MAX_PER_BRANCH };
