const mongoose = require("mongoose");
const tenantPlugin = require("../plugins/tenantPlugin");

/**
 * Tenant-defined group of classes (e.g. Studio, Functional, Cycling).
 * Packages can open a category so credits apply to every class in that group.
 */
const classCategorySchema = new mongoose.Schema(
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

classCategorySchema.plugin(tenantPlugin);
classCategorySchema.index({ tenantId: 1, name: 1 });
classCategorySchema.index({ tenantId: 1, isActive: 1 });

module.exports = mongoose.models.ClassCategory
    || mongoose.model("ClassCategory", classCategorySchema);
