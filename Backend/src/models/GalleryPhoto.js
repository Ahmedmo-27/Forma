const mongoose = require("mongoose");
const tenantPlugin = require("../plugins/tenantPlugin");

/** One branch photo for the member app's Gallery (settings.memberApp.gallery). */
const galleryPhotoSchema = new mongoose.Schema(
    {
        locationId: { type: mongoose.Schema.Types.ObjectId, ref: "Location", required: true },
        // Storage key ("gal-…").
        key: { type: String, required: true },
        // Kept but not shown in the app.
        hidden: { type: Boolean, default: false },
        createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    },
    { timestamps: true }
);

galleryPhotoSchema.plugin(tenantPlugin);
galleryPhotoSchema.index({ tenantId: 1, locationId: 1, createdAt: 1 });

module.exports = mongoose.models.GalleryPhoto || mongoose.model("GalleryPhoto", galleryPhotoSchema);
