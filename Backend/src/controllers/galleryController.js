/**
 * Branch photo Gallery for the member app.
 * Staff (Owner): /api/tenant/me/gallery. Members: /api/member-portal/gallery.
 */
const gallery = require("../services/memberApp/gallery");
const logger = require("../utils/logger");

function fail(res, error, what) {
    if (error instanceof gallery.GalleryError) return res.status(error.status).json({ code: error.code, message: error.message });
    if (error.statusCode && error.statusCode < 500) return res.status(error.statusCode).json({ message: error.message });
    logger.error("gallery", `Gallery ${what} failed`, { error: error.message });
    return res.status(500).json({ message: "Something went wrong with the gallery. Try again." });
}

const listPhotos = async (req, res) => {
    try {
        return res.json({ photos: await gallery.listForStaff(req.user.tenantId), maxPerBranch: gallery.MAX_PER_BRANCH });
    } catch (error) {
        return fail(res, error, "list");
    }
};

const addPhoto = async (req, res) => {
    try {
        return res.status(201).json({ photo: await gallery.addPhoto(req.user, req.body?.locationId, req.file) });
    } catch (error) {
        return fail(res, error, "upload");
    }
};

const updatePhoto = async (req, res) => {
    try {
        return res.json({ photo: await gallery.setHidden(req.user.tenantId, req.params.id, req.body?.hidden) });
    } catch (error) {
        return fail(res, error, "update");
    }
};

const deletePhoto = async (req, res) => {
    try {
        await gallery.removePhoto(req.user.tenantId, req.params.id);
        return res.json({ ok: true });
    } catch (error) {
        return fail(res, error, "delete");
    }
};

const getMemberGallery = async (req, res) => {
    try {
        return res.json(await gallery.memberGallery(req.tenant));
    } catch (error) {
        return fail(res, error, "member view");
    }
};

module.exports = { listPhotos, addPhoto, updatePhoto, deletePhoto, getMemberGallery };
