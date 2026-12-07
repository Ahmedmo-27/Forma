const mongoose = require("mongoose");
const { enforceEgpCurrency } = require("./forceEgp");
const { FEATURE_KEYS } = require("../config/featureRegistry");

/** Every feature key a tenant type can include. */
const ALL_FEATURES = [...FEATURE_KEYS];

const TYPE_KEY_PATTERN = /^[a-z0-9][a-z0-9_-]{1,31}$/;

const ALL_ROLES = [
    "Owner",
    "Receptionist",
    "Coach",
    "Head Coach",
    "Accountant",
    "Sales",
    "Sales Manager",
    "General Manager",
    "Retail",
];

const PERIOD_MONTHS = [3, 6, 12];

const typePriceSchema = new mongoose.Schema(
    {
        periodMonths: {
            type: Number,
            required: true,
            enum: PERIOD_MONTHS,
        },
        amount: {
            type: Number,
            required: true,
            min: 0,
        },
        currency: {
            type: String,
            default: "EGP",
            uppercase: true,
            trim: true,
        },
        isActive: {
            type: Boolean,
            default: true,
        },
    },
    { _id: false }
);

const behaviorSchema = new mongoose.Schema(
    {
        openGymDropIns: { type: Boolean, default: false },
        sessionDropIns: { type: Boolean, default: false },
        sessionsAndSchedule: { type: Boolean, default: false },
    },
    { _id: false }
);

const tenantTypeSchema = new mongoose.Schema(
    {
        key: {
            type: String,
            required: true,
            unique: true,
            trim: true,
            lowercase: true,
            match: [TYPE_KEY_PATTERN, "Type key must be 2-32 lowercase letters, numbers, hyphens or underscores"],
        },
        name: {
            type: String,
            required: true,
            trim: true,
        },
        description: {
            type: String,
            default: "",
        },
        features: [{ type: String }],
        allowedRoles: [{ type: String }],
        // Per-role privilege keys (accessCatalog) or area keys; applied onto Tenant.roleAccess.
        defaultRoleAccess: {
            type: mongoose.Schema.Types.Mixed,
            default: () => ({}),
        },
        limits: {
            maxMembers: { type: Number, default: 500 },
            maxStaff: { type: Number, default: 10 },
            maxBranches: { type: Number, default: 1 },
        },
        fairUseCaps: {
            storageGb: { type: Number, default: 25 },
            whatsappMessagesMonthly: { type: Number, default: 2000 },
        },
        behavior: {
            type: behaviorSchema,
            default: () => ({}),
        },
        prices: {
            type: [typePriceSchema],
            default: () => [],
        },
        visibility: {
            type: String,
            enum: ["public", "hidden", "archived"],
            default: "public",
            index: true,
        },
        featured: {
            type: Boolean,
            default: false,
        },
        sortOrder: {
            type: Number,
            default: 0,
        },
        isActive: {
            type: Boolean,
            default: true,
        },
        // Built-in types (gym, academy) cannot be hard-deleted.
        isBuiltIn: {
            type: Boolean,
            default: false,
        },
    },
    { timestamps: true }
);

tenantTypeSchema.index({ isActive: 1, sortOrder: 1 });

enforceEgpCurrency(tenantTypeSchema);

/**
 * Resolve template price for a period. Returns null when missing/inactive.
 */
function resolveTypePrice(tenantType, periodMonths) {
    const period = Number(periodMonths);
    const prices = Array.isArray(tenantType?.prices) ? tenantType.prices : [];
    const match = prices.find(
        (p) => Number(p.periodMonths) === period && p.isActive !== false
    );
    return match || null;
}

try {
    module.exports = mongoose.model("TenantType");
} catch (_) {
    module.exports = mongoose.model("TenantType", tenantTypeSchema);
}
module.exports.ALL_FEATURES = ALL_FEATURES;
module.exports.ALL_ROLES = ALL_ROLES;
module.exports.TYPE_KEY_PATTERN = TYPE_KEY_PATTERN;
module.exports.PERIOD_MONTHS = PERIOD_MONTHS;
module.exports.resolveTypePrice = resolveTypePrice;
