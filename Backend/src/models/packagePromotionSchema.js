const mongoose = require("mongoose");

const PROMOTION_TYPES = [
    "package",
    "product",
    "freeze_days",
    "invitations",
    "pt_sessions",
    "session_credits",
];

const REF_REQUIRED_TYPES = new Set(["package", "product"]);

/**
 * Gift line attached to a catalog package, exception request, or purchase snapshot.
 */
const packagePromotionSchema = new mongoose.Schema(
    {
        type: {
            type: String,
            enum: PROMOTION_TYPES,
            required: true,
        },
        refId: {
            type: mongoose.Schema.Types.ObjectId,
            default: null,
        },
        quantity: {
            type: Number,
            default: 1,
            min: 1,
        },
        name: {
            type: String,
            default: "",
            trim: true,
            maxlength: 160,
        },
    },
    { _id: false }
);

module.exports = {
    PROMOTION_TYPES,
    REF_REQUIRED_TYPES,
    packagePromotionSchema,
};
