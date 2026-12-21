const mongoose = require("mongoose");
const tenantPlugin = require("../plugins/tenantPlugin");
const { CLASS_ICONS } = require("../utils/classIcons");

const sessionSchema = new mongoose.Schema(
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
        // Optional group — packages that open this category cover the session
        categoryId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "SessionCategory",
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
        // Shown in the member app / web portal schedule and drop-in prices.
        visibleInApp: {
            type: Boolean,
            default: true,
        },
        allowDropIn: {
            type: Boolean,
            default: true,
        },
        // null = use tenant settings.defaultSessionDropInPrice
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
        // Picture shown in the member app schedule (storage key, "class-…").
        imageKey: {
            type: String,
            default: null,
        },
        // How this class looks in the app schedule: follow the gym's look
        // (settings.memberApp.schedule.look), or its own: show = picture, icons = icon only, hide = plain.
        appPictures: {
            type: String,
            enum: ["default", "show", "icons", "hide"],
            default: "default",
        },
        // Chosen icon key (utils/classIcons). null = picked automatically from the name.
        appIcon: {
            type: String,
            enum: [...CLASS_ICONS, null],
            default: null,
        },
        createdBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: true,
        },
    },
    { timestamps: true }
);

sessionSchema.plugin(tenantPlugin);
sessionSchema.index({ tenantId: 1, name: 1 });
sessionSchema.index({ tenantId: 1, isActive: 1 });
sessionSchema.index({ tenantId: 1, categoryId: 1, isActive: 1 });

module.exports = mongoose.models.Session || mongoose.model("Session", sessionSchema, "classes"); // keeps the existing collection
