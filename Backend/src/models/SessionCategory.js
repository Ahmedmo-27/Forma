const mongoose = require("mongoose");
const tenantPlugin = require("../plugins/tenantPlugin");

/**
 * Tenant-defined group of sessions (e.g. Studio, Functional, Cycling).
 * Packages can open a category so credits apply to every session in that group.
 */
const sessionCategorySchema = new mongoose.Schema(
    {
        name: {
            type: String,
            required: true,
            trim: true,
            maxlength: 120,
        },
        description: {
            type: String,
            default: null,
            trim: true,
            maxlength: 1000,
        },
        isActive: {
            type: Boolean,
            default: true,
        },
        createdBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: true,
        },
    },
    { timestamps: true }
);

sessionCategorySchema.plugin(tenantPlugin);
sessionCategorySchema.index({ tenantId: 1, name: 1 });
sessionCategorySchema.index({ tenantId: 1, isActive: 1 });

module.exports = mongoose.models.SessionCategory
    || mongoose.model("SessionCategory", sessionCategorySchema, "classcategories"); // keeps the existing collection
