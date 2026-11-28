const mongoose = require("mongoose");
const tenantPlugin = require("../plugins/tenantPlugin");

const classSchema = new mongoose.Schema(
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
        // Optional group — packages that open this category cover the class
        categoryId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "ClassCategory",
            default: null,
        },
        defaultDurationMinutes: {
            type: Number,
            default: 60,
            min: 15,
            max: 24 * 60,
        },
        defaultCapacity: {
            type: Number,
            default: 20,
            min: 1,
            max: 500,
        },
        allowDropIn: {
            type: Boolean,
            default: true,
        },
        // null = use tenant settings.defaultClassDropInPrice
        dropInPrice: {
            type: Number,
            default: null,
            min: 0,
        },
        locationScope: {
            type: String,
            enum: ["all", "branches"],
            default: "all",
        },
        eligibleLocationIds: [{
            type: mongoose.Schema.Types.ObjectId,
            ref: "Location",
        }],
        createdBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: true,
        },
    },
    { timestamps: true }
);

classSchema.plugin(tenantPlugin);
classSchema.index({ tenantId: 1, name: 1 });
classSchema.index({ tenantId: 1, isActive: 1 });
classSchema.index({ tenantId: 1, categoryId: 1, isActive: 1 });

module.exports = mongoose.models.Class || mongoose.model("Class", classSchema);
