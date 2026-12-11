/**
 * How exercises are grouped for search: muscle group, body region and training-day tags. They are worked out
 * from the exercise's muscles, movement and category, the same way for library and gym exercises, so a
 * coach never tags them by hand and they can't drift apart.
 *
 *   muscleGroup   the primary muscle's group: chest, back, shoulders, arms, core, legs, neck, full_body, cardio
 *   muscleGroups  every group the exercise works (primary and secondary)
 *   bodyRegion    upper | lower | core | full_body
 *   splitTags     which training days it belongs to: push, pull, legs, upper, lower, full_body, chest, back,
 *                 shoulders, arms, core, cardio, stretching. "Back day", "Upper body" and "Pull day" are
 *                 just filters on these.
 */

const MUSCLE_GROUP = {
    chest: "chest",
    upper_back: "back", lats: "back", lower_back: "back", traps: "back",
    front_delts: "shoulders", side_delts: "shoulders", rear_delts: "shoulders",
    biceps: "arms", triceps: "arms", forearms: "arms",
    abs: "core", obliques: "core",
    glutes: "legs", quads: "legs", hamstrings: "legs", adductors: "legs", abductors: "legs", calves: "legs",
    neck: "neck",
    full_body: "full_body",
    cardio: "cardio",
};

const MUSCLE_GROUPS = ["chest", "back", "shoulders", "arms", "core", "legs", "neck", "full_body", "cardio"];
const BODY_REGIONS = ["upper", "lower", "core", "full_body"];
const SPLIT_TAGS = [
    "push", "pull", "legs", "upper", "lower", "full_body", "chest", "back", "shoulders", "arms", "core", "cardio", "stretching",
];

const REGION_OF_GROUP = {
    chest: "upper", back: "upper", shoulders: "upper", arms: "upper", neck: "upper",
    legs: "lower", core: "core", full_body: "full_body", cardio: "full_body",
};

// Primary muscles that put an upper-body exercise on push day or pull day.
const PUSH_MUSCLES = new Set(["chest", "front_delts", "side_delts", "triceps"]);
const PULL_MUSCLES = new Set(["lats", "upper_back", "traps", "rear_delts", "biceps", "forearms", "lower_back"]);

function groupOf(muscle) {
    return MUSCLE_GROUP[muscle] || "full_body";
}

/**
 * @param {{ primaryMuscle: string, secondaryMuscles?: string[], movement?: string, category?: string }} exercise
 * @returns {{ muscleGroup: string, muscleGroups: string[], bodyRegion: string, splitTags: string[] }}
 */
function classifyExercise(exercise) {
    const primary = exercise.primaryMuscle;
    const muscleGroup = groupOf(primary);
    const muscleGroups = [...new Set([muscleGroup, ...(exercise.secondaryMuscles || []).map(groupOf)])];
    const movement = exercise.movement;
    const category = exercise.category || "strength";
    const isStretch = category === "stretching" || movement === "mobility";
    const isCardio = category === "cardio" || movement === "cardio" || primary === "cardio";
    const bodyRegion = movement === "full_body" ? "full_body" : REGION_OF_GROUP[muscleGroup] || "full_body";

    const tags = new Set();
    if (isStretch) tags.add("stretching");
    if (isCardio) tags.add("cardio");
    if (!isCardio) {
        if (["chest", "back", "shoulders", "arms", "core"].includes(muscleGroup)) tags.add(muscleGroup);
        if (muscleGroup === "legs") tags.add("legs");
        if (bodyRegion === "upper") tags.add("upper");
        if (bodyRegion === "lower") tags.add("lower");
        if (bodyRegion === "full_body") tags.add("full_body");
    }
    // Stretches and cardio don't belong on a push or pull day.
    if (!isStretch && !isCardio && bodyRegion === "upper") {
        if (PUSH_MUSCLES.has(primary) || (movement === "push" && !PULL_MUSCLES.has(primary))) tags.add("push");
        if (PULL_MUSCLES.has(primary) || (movement === "pull" && !PUSH_MUSCLES.has(primary))) tags.add("pull");
    }
    return { muscleGroup, muscleGroups, bodyRegion, splitTags: SPLIT_TAGS.filter((t) => tags.has(t)) };
}

module.exports = { classifyExercise, groupOf, MUSCLE_GROUP, MUSCLE_GROUPS, BODY_REGIONS, SPLIT_TAGS };
