/**
 * Moves ticks a member logged against an older plan version onto the current version.
 *
 * Exercises, meals and foods are matched by their own id when it survived the edit, otherwise by what they are:
 * the n-th time the same exercise (or food) appears. Sets and plain meal positions keep their index. Anything
 * the coach removed from the plan is dropped and counted, so the member's other ticks are still saved.
 */

const idOf = (v) => (v == null ? null : String(v._id || v));

/** For each old position, the new position (or -1): same _id first, then the n-th occurrence of the same `refKey`. */
function matchPositions(oldList = [], newList = [], refKey) {
    const byId = new Map(newList.map((x, i) => [idOf(x._id), i]).filter(([id]) => id));
    const used = new Set();
    const map = oldList.map((x) => {
        const i = x._id != null ? byId.get(idOf(x._id)) : undefined;
        if (i === undefined || used.has(i)) return undefined;
        used.add(i);
        return i;
    });
    // Second pass, in order: what lost its id takes the first unmatched entry with the same exercise (or food).
    return oldList.map((x, oldIdx) => {
        if (map[oldIdx] !== undefined) return map[oldIdx];
        const ref = refKey ? idOf(x[refKey]) : null;
        if (!ref) return -1;
        const i = newList.findIndex((y, j) => !used.has(j) && idOf(y[refKey]) === ref);
        if (i !== -1) used.add(i);
        return i;
    });
}

/**
 * @param {object} oldDay  the workout day as published in the version the phone used
 * @param {object} newDay  the same day (by key) in the current version
 * @param {Array<{exerciseIdx, setIdx}>} entries
 * @returns {{ entries: Array, dropped: number }}
 */
function remapWorkoutEntries(oldDay, newDay, entries) {
    const exMap = matchPositions(oldDay?.exercises || [], newDay?.exercises || [], "exerciseId");
    const out = [];
    let dropped = 0;
    for (const e of entries) {
        const to = exMap[e.exerciseIdx];
        const ex = to >= 0 ? newDay.exercises[to] : null;
        if (!ex || !(ex.sets || [])[e.setIdx]) {
            dropped += 1;
            continue;
        }
        out.push({ ...e, exerciseIdx: to });
    }
    return { entries: out, dropped };
}

/**
 * @param {object} oldDayType  the nutrition day type in the version the phone used
 * @param {object} newDayType  the same day type (by key) now
 * @param {Array<{mealIdx, done, itemsDone}>} meals
 */
function remapNutritionMeals(oldDayType, newDayType, meals) {
    const oldMeals = oldDayType?.meals || [];
    const newMeals = newDayType?.meals || [];
    const mealMap = matchPositions(oldMeals, newMeals, null);
    const out = [];
    let dropped = 0;
    for (const m of meals) {
        let to = mealMap[m.mealIdx];
        // A meal with no surviving id: fall back to the same name, then the same position.
        if (to === -1 || to === undefined) {
            const name = oldMeals[m.mealIdx]?.name;
            to = newMeals.findIndex((x) => x.name && x.name === name);
            if (to === -1 && newMeals[m.mealIdx]) to = m.mealIdx;
        }
        const meal = to >= 0 ? newMeals[to] : null;
        if (!meal) {
            dropped += 1 + (m.itemsDone || []).length;
            continue;
        }
        const itemMap = matchPositions(oldMeals[m.mealIdx]?.items || [], meal.items || [], "foodId");
        const itemsDone = [];
        for (const i of m.itemsDone || []) {
            if (itemMap[i] >= 0) itemsDone.push(itemMap[i]);
            else dropped += 1;
        }
        out.push({ ...m, mealIdx: to, itemsDone: [...new Set(itemsDone)].sort((a, b) => a - b) });
    }
    return { meals: out, dropped };
}

/** Without a stored copy of the old version: keep what still fits by position, drop the rest. */
function keepFittingWorkout(day, entries) {
    const kept = entries.filter((e) => (day.exercises || [])[e.exerciseIdx]?.sets?.[e.setIdx]);
    return { entries: kept, dropped: entries.length - kept.length };
}

function keepFittingNutrition(dayType, meals) {
    let dropped = 0;
    const out = [];
    for (const m of meals) {
        const meal = (dayType.meals || [])[m.mealIdx];
        if (!meal) {
            dropped += 1 + (m.itemsDone || []).length;
            continue;
        }
        const itemsDone = (m.itemsDone || []).filter((i) => (meal.items || [])[i]);
        dropped += (m.itemsDone || []).length - itemsDone.length;
        out.push({ ...m, itemsDone });
    }
    return { meals: out, dropped };
}

module.exports = { matchPositions, remapWorkoutEntries, remapNutritionMeals, keepFittingWorkout, keepFittingNutrition };
