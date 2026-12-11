const mongoose = require("mongoose");
const { buildFoodSearchTokens } = require("../utils/foodSearchText");
const { classifyExercise, MUSCLE_GROUPS, BODY_REGIONS, SPLIT_TAGS } = require("../utils/exerciseTaxonomy");

/**
 * Pieces shared by ReferenceExercise (platform-wide library) and CustomExercise (one gym's exercises).
 * Search uses the same Arabic/English normalisation as foods (utils/foodSearchText).
 */

const MUSCLES = [
    "chest", "upper_back", "lats", "lower_back", "traps", "front_delts", "side_delts", "rear_delts",
    "biceps", "triceps", "forearms", "abs", "obliques", "glutes", "quads", "hamstrings", "adductors",
    "abductors", "calves", "neck", "full_body", "cardio",
];

// push / pull / squat / hinge / lunge / carry / core / cardio / mobility. Lets a builder balance a week.
const MOVEMENTS = ["push", "pull", "squat", "hinge", "lunge", "carry", "core", "cardio", "mobility", "full_body"];

const EQUIPMENT_TYPES = [
    "barbell", "dumbbell", "machine", "cable", "smith", "kettlebell", "bodyweight", "band", "ez_bar",
    "trap_bar", "plate", "medicine_ball", "trx", "cardio_machine", "other",
];

// What a set records, so the workout builder shows the right columns:
// reps_weight (bench press), reps (push-ups), time (plank), distance_time (treadmill run).
const TRACKING_TYPES = ["reps_weight", "reps", "time", "distance_time"];

const LEVELS = ["beginner", "intermediate", "advanced"];

// Training style, from the dataset: lets a coach find stretches, plyometrics or Olympic lifts.
const CATEGORIES = ["strength", "stretching", "cardio", "plyometrics", "powerlifting", "olympic_weightlifting", "strongman"];
const MECHANICS = ["compound", "isolation"];
const FORCES = ["push", "pull", "static"];

// start / end: the two positions of the movement. demo: any other picture (a coach's own photo).
const IMAGE_POSITIONS = ["start", "end", "demo"];
const MAX_IMAGES = 6;

/**
 * A picture of the exercise. `source` says where `key` points:
 *   platform  a key under the shared exercise media store (utils/exerciseMedia), e.g. exercises/fedb/x/0.webp
 *   upload    a file the gym uploaded, stored privately in the gym's own storage
 */
const exerciseImageSchema = new mongoose.Schema(
    {
        key: { type: String, required: true, trim: true, maxlength: 200 },
        source: { type: String, enum: ["platform", "upload"], default: "platform" },
        position: { type: String, enum: IMAGE_POSITIONS, default: "demo" },
    },
    { _id: false }
);

const localizedText = (maxlength) => ({
    en: { type: String, trim: true, maxlength, default: null },
    ar: { type: String, trim: true, maxlength, default: null },
});

/** Fields every exercise has, whatever its source. */
function baseExerciseFields() {
    return {
        name: localizedText(160),
        aliases: {
            en: { type: [{ type: String, trim: true, maxlength: 80 }], default: [] },
            ar: { type: [{ type: String, trim: true, maxlength: 80 }], default: [] },
        },
        primaryMuscle: { type: String, enum: MUSCLES, required: true },
        secondaryMuscles: { type: [{ type: String, enum: MUSCLES }], default: [] },
        movement: { type: String, enum: MOVEMENTS, required: true },
        equipmentType: { type: String, enum: EQUIPMENT_TYPES, required: true },
        // The exact piece of equipment from the equipment catalog (ReferenceEquipment.slug), e.g.
        // "lat_pulldown_machine". equipmentType stays the broad kind (cable, machine, dumbbell...).
        equipmentKey: { type: String, trim: true, lowercase: true, maxlength: 80, default: null },
        trackingType: { type: String, enum: TRACKING_TYPES, default: "reps_weight" },
        category: { type: String, enum: CATEGORIES, default: "strength" },
        mechanic: { type: String, enum: [...MECHANICS, null], default: null },
        force: { type: String, enum: [...FORCES, null], default: null },
        level: { type: String, enum: LEVELS, default: "beginner" },
        unilateral: { type: Boolean, default: false },
        // Short coaching cues ("keep the elbows at 45°"), one line each.
        cues: {
            en: { type: [{ type: String, trim: true, maxlength: 200 }], default: [] },
            ar: { type: [{ type: String, trim: true, maxlength: 200 }], default: [] },
        },
        // Step-by-step technique, one step per line.
        instructions: {
            en: { type: [{ type: String, trim: true, maxlength: 1200 }], default: [] },
            ar: { type: [{ type: String, trim: true, maxlength: 1200 }], default: [] },
        },
        images: { type: [exerciseImageSchema], default: [] },
        // A demo video or image (https only, checked by the API).
        mediaUrl: { type: String, trim: true, maxlength: 500, default: null },
        // Worked out from the fields above on every save (utils/exerciseTaxonomy); never set by hand.
        muscleGroup: { type: String, enum: MUSCLE_GROUPS, default: null },
        muscleGroups: { type: [{ type: String, enum: MUSCLE_GROUPS }], default: [] },
        bodyRegion: { type: String, enum: BODY_REGIONS, default: null },
        splitTags: { type: [{ type: String, enum: SPLIT_TAGS }], default: [] },
        archived: { type: Boolean, default: false },
        searchTokens: { type: [String], default: [] },
    };
}

function validateExerciseName(exercise) {
    return exercise?.name?.en || exercise?.name?.ar ? null : "An exercise needs a name in English or Arabic.";
}

function applyExerciseHooks(schema) {
    schema.pre("validate", function () {
        const message = validateExerciseName(this);
        if (message) this.invalidate("name", message);
        this.searchTokens = buildFoodSearchTokens(this);
        Object.assign(this, classifyExercise(this));
    });
    schema.path("images").validate((list) => (list || []).length <= MAX_IMAGES, `At most ${MAX_IMAGES} pictures.`);
    schema.path("secondaryMuscles").validate((list) => (list || []).length <= 6, "At most 6 secondary muscles.");
}

module.exports = {
    MUSCLES,
    MOVEMENTS,
    EQUIPMENT_TYPES,
    TRACKING_TYPES,
    LEVELS,
    CATEGORIES,
    MECHANICS,
    FORCES,
    IMAGE_POSITIONS,
    MAX_IMAGES,
    MUSCLE_GROUPS,
    BODY_REGIONS,
    SPLIT_TAGS,
    baseExerciseFields,
    applyExerciseHooks,
    validateExerciseName,
};
