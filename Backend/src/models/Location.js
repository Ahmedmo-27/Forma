const mongoose = require("mongoose");
const tenantPlugin = require("../plugins/tenantPlugin");

// A gym's own peak window, in the gym's wall-clock time (tenant timezone).
// end <= start means the window runs past midnight into the next day.
const peakWindowSchema = new mongoose.Schema(
    {
        day: { type: Number, min: 0, max: 6, required: true }, // 0 = Sunday
        start: { type: String, required: true, match: /^([01]\d|2[0-3]):[0-5]\d$/ },
        end: { type: String, required: true, match: /^([01]\d|2[0-3]):[0-5]\d$/ },
    },
    { _id: false }
);

const occupancySchema = new mongoose.Schema(
    {
        // Show live busyness for this branch in the member app.
        enabled: { type: Boolean, default: false },
        // Members in the branch at which it counts as "busy". null = no level shown.
        busyAt: { type: Number, default: null, min: 1, max: 5000 },
        // Members at which it counts as "packed". null = 1.5 x busyAt.
        packedAt: { type: Number, default: null, min: 1, max: 10000 },
        // Members see the headcount, not only the level.
        showHeadcount: { type: Boolean, default: false },
        // How long an open-gym or PT check-in counts as being in the branch.
        visitMinutes: { type: Number, default: 120, min: 30, max: 300 },
        // A class check-in counts until the class ends plus this many minutes.
        classBufferMinutes: { type: Number, default: 15, min: 0, max: 60 },
        peakHours: { type: [peakWindowSchema], default: [] },
    },
    { _id: false }
);

const locationSchema = new mongoose.Schema(
    {
        name: {
            type: String,
            required: true,
            trim: true,
        },
        // Tenant-unique business code, e.g. LOC-001
        locationId: {
            type: String,
            required: true,
            trim: true,
            uppercase: true,
        },
        // Google Maps link
        branch_location: {
            type: String,
            default: "",
            trim: true,
        },
        // Open gym / day-use drop-in. null = use tenant defaultOpenGymDropInPrice
        openGymDropInPrice: {
            type: Number,
            default: null,
            min: 0,
        },
        // How members check in at this branch: the desk scans the member's QR
        // code, or the member taps a physical access card (RFID/NFC) on a reader.
        // null = follow the gym default (Tenant.settings.defaultCheckInMode).
        checkInMode: {
            type: String,
            enum: ["QR", "ACCESS_CARD", null],
            default: null,
        },
        // How busy the branch is, shown on the member app's home screen.
        // See services/occupancy/rules.js for how these values are used.
        occupancy: { type: occupancySchema, default: () => ({}) },
    },
    { timestamps: true }
);

locationSchema.plugin(tenantPlugin);

locationSchema.index({ tenantId: 1, locationId: 1 }, { unique: true });
locationSchema.index({ tenantId: 1, name: 1 });

module.exports = mongoose.models.Location || mongoose.model("Location", locationSchema);
module.exports.CHECK_IN_MODES = ["QR", "ACCESS_CARD"];
