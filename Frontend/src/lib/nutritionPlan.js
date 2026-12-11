/**
 * Nutrition plan builder helpers (C3). Same maths and rules as the backend
 * (Backend/src/services/coaching/nutritionMath.js and validation/nutritionPlanSchemas.js), so the builder shows
 * live totals while the coach edits. The server recomputes every item on save; these numbers are a preview.
 *
 * Local item shape = the server item plus client-only fields that start with `_`:
 *   _servings  [{ label: { en, ar }, grams }]  the food's serving sizes, known after picking from search
 *   _unitGrams grams in one `unitLabel`
 */

export const LIMITS = { dayTypes: 7, mealsPerDay: 8, itemsPerMeal: 25, alternativesPerItem: 5 };
export const NUTRIENTS = ['kcal', 'proteinG', 'carbsG', 'fatG', 'fiberG'];
export const TARGET_KEYS = [...NUTRIENTS, 'waterL'];
export const GOALS = ['fat_loss', 'hypertrophy', 'strength', 'endurance', 'general', 'mobility'];
export const ACTIVITY_LEVELS = ['sedentary', 'light', 'moderate', 'active', 'very_active'];
export const DAY_MODES = ['same', 'training_rest', 'per_weekday'];
/** Weekdays in the order an Egyptian week is read (Saturday first). 0 = Sunday, like Date#getDay. */
export const WEEK_ORDER = [6, 0, 1, 2, 3, 4, 5];

const round = (v) => Math.round(v);
export const round1 = (v) => Math.round(v * 10) / 10;
const num = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));

export function isGrams(unit) {
  return !unit || String(unit).trim().toLowerCase() === 'g';
}

/** Nutrients for `grams` of a food from its per-100 g values (food DB names: kcal, protein, carbs, fat, fiber). */
export function itemNutrients(per100g, grams) {
  const g = num(grams) || 0;
  const at = (key) => ((num(per100g?.[key]) || 0) * g) / 100;
  return {
    kcal: round(at('kcal')),
    proteinG: round1(at('protein')),
    carbsG: round1(at('carbs')),
    fatG: round1(at('fat')),
    fiberG: round1(at('fiber')),
  };
}

export function kcalFromMacros({ proteinG = 0, carbsG = 0, fatG = 0 } = {}) {
  return 4 * (num(proteinG) || 0) + 4 * (num(carbsG) || 0) + 9 * (num(fatG) || 0);
}

/** Percentage of `kcal` that `grams` of a macro provide. */
export function pctOfKcal(macro, grams, kcal) {
  const k = num(kcal);
  const g = num(grams);
  if (!k || g == null) return null;
  return round(((macro === 'fatG' ? 9 : 4) * g * 100) / k);
}

/** Grams of a macro that give `pct` % of `kcal`. */
export function gramsFromPct(macro, pct, kcal) {
  const k = num(kcal);
  const p = num(pct);
  if (!k || p == null) return null;
  return round((k * p) / 100 / (macro === 'fatG' ? 9 : 4));
}

/** "on" inside ±tolerance, "near" within twice the tolerance, "off" beyond it; null without a target. */
export function targetStatus(actual, target, tolerancePct = 5) {
  const t = num(target);
  if (!t) return null;
  const diffPct = (((num(actual) || 0) - t) / t) * 100;
  const tol = num(tolerancePct) ?? 5;
  const abs = Math.abs(diffPct);
  return { diffPct: round1(diffPct), status: abs <= tol ? 'on' : abs <= tol * 2 ? 'near' : 'off' };
}

export const STATUS_COLORS = { on: 'var(--green)', near: 'var(--amber, #b45309)', off: 'var(--red)' };

export function effectiveTargets(planTargets = {}, dayTargets = null) {
  const out = {};
  for (const k of TARGET_KEYS) {
    const own = num(dayTargets?.[k]);
    out[k] = own != null ? own : num(planTargets?.[k]);
  }
  return out;
}

function emptyTotals() {
  return { kcal: 0, proteinG: 0, carbsG: 0, fatG: 0, fiberG: 0 };
}

function roundTotals(t) {
  return { kcal: round(t.kcal), proteinG: round1(t.proteinG), carbsG: round1(t.carbsG), fatG: round1(t.fatG), fiberG: round1(t.fiberG) };
}

export function mealTotals(meal) {
  const total = emptyTotals();
  for (const item of meal?.items || []) for (const k of NUTRIENTS) total[k] += num(item[k]) || 0;
  return roundTotals(total);
}

/** Totals for one day type against its targets. Alternatives don't count. */
export function dayTypeTotals(content, dayType) {
  const total = emptyTotals();
  const meals = (dayType?.meals || []).map((m) => {
    const mt = mealTotals(m);
    for (const k of NUTRIENTS) total[k] += mt[k];
    return mt;
  });
  const totals = roundTotals(total);
  const targets = effectiveTargets(content?.targets, dayType?.targets);
  const vsTargets = {};
  for (const k of NUTRIENTS) vsTargets[k] = targetStatus(totals[k], targets[k], content?.tolerancePct);
  const offTargets = NUTRIENTS.filter((k) => vsTargets[k] && vsTargets[k].status !== 'on');
  return { meals, totals, targets, vsTargets, offTargets };
}

/** Day types that are outside tolerance on any target: the publish check warns about these. */
export function publishWarnings(content) {
  return (content?.dayTypes || [])
    .map((dt) => ({ key: dt.key, name: dt.name, off: dayTypeTotals(content, dt).offTargets }))
    .filter((w) => w.off.length);
}

/** Name in the UI language first. */
export function foodName(name, lang) {
  if (!name) return '';
  return (lang === 'ar' ? name.ar || name.en : name.en || name.ar) || '';
}

export function servingLabel(serving, lang) {
  return foodName(serving?.label, lang);
}

/** A new local item from a food search result (`food` = serializeFood shape). */
export function itemFromFood(food, { quantity, unitLabel = 'g' } = {}) {
  const servings = food.servings || [];
  const serving = isGrams(unitLabel) ? null : servings.find((s) => [s.label?.en, s.label?.ar].includes(unitLabel));
  const unitGrams = serving ? Number(serving.grams) : 1;
  const unit = serving ? unitLabel : 'g';
  const qty = num(quantity) ?? (serving ? 1 : 100);
  const grams = round1(qty * unitGrams);
  return {
    foodKind: food.kind,
    foodId: food.id,
    nameSnapshot: { en: food.name?.en || null, ar: food.name?.ar || null },
    per100gSnapshot: food.per100g,
    quantity: qty,
    unitLabel: unit,
    grams,
    ...itemNutrients(food.per100g, grams),
    alternatives: [],
    _servings: servings,
    _unitGrams: unitGrams,
  };
}

/** Grams in one unit of the item's current unit. */
export function unitGramsOf(item) {
  if (isGrams(item.unitLabel)) return 1;
  if (num(item._unitGrams)) return Number(item._unitGrams);
  const s = (item._servings || []).find((x) => [x.label?.en, x.label?.ar].includes(item.unitLabel));
  if (s) return Number(s.grams);
  return num(item.quantity) ? Number(item.grams) / Number(item.quantity) : 1;
}

/** Units the coach can pick for an item: grams, the current unit, and the food's servings when known. */
export function unitOptions(item, lang) {
  const out = [{ value: 'g', grams: 1, label: 'g' }];
  const seen = new Set(['g']);
  for (const s of item._servings || []) {
    const value = s.label?.en || s.label?.ar;
    if (!value || seen.has(value)) continue;
    seen.add(value);
    out.push({ value, grams: Number(s.grams), label: servingLabel(s, lang) || value });
  }
  if (!seen.has(item.unitLabel) && !isGrams(item.unitLabel)) {
    out.push({ value: item.unitLabel, grams: unitGramsOf(item), label: item.unitLabel });
  }
  return out;
}

/** Item after a quantity or unit change, with recomputed grams and nutrients. */
export function withAmount(item, { quantity = item.quantity, unitLabel = item.unitLabel } = {}) {
  let unitGrams;
  if (isGrams(unitLabel)) unitGrams = 1;
  else if (unitLabel === item.unitLabel) unitGrams = unitGramsOf(item);
  else unitGrams = unitOptions(item).find((o) => o.value === unitLabel)?.grams || 1;
  const qty = num(quantity) ?? 0;
  const grams = round1(qty * unitGrams);
  return { ...item, quantity: quantity === '' ? '' : qty, unitLabel: isGrams(unitLabel) ? 'g' : unitLabel, _unitGrams: unitGrams, grams, ...itemNutrients(item.per100gSnapshot, grams) };
}

// ------------------------------------------------------------------ day types

let keySeq = 0;
export function newKey(prefix = 'd') {
  keySeq += 1;
  return `${prefix}${Date.now().toString(36)}${keySeq}`;
}

/** Deep copy of meals without server ids, so copies are saved as new items. */
export function copyMeals(meals) {
  const strip = (v) => {
    if (Array.isArray(v)) return v.map(strip);
    if (v && typeof v === 'object') {
      const out = {};
      for (const [k, val] of Object.entries(v)) if (k !== '_id') out[k] = strip(val);
      return out;
    }
    return v;
  };
  return strip(meals || []);
}

/**
 * Day types for a new day mode, keeping the coach's work: the first day type's meals are copied into new ones.
 * `names` = { everyDay, training, rest, weekday: (n) => name }.
 */
export function dayTypesForMode(mode, current = [], names) {
  const first = current[0] || { meals: [] };
  const find = (key) => current.find((d) => d.key === key);
  if (mode === 'same') {
    return [{ ...first, key: 'all', name: names.everyDay, weekdays: [0, 1, 2, 3, 4, 5, 6] }];
  }
  if (mode === 'training_rest') {
    const training = find('training') || { ...first, key: 'training', targets: first.targets || null };
    const rest = find('rest') || { key: 'rest', targets: null, meals: copyMeals(first.meals) };
    return [
      { ...training, key: 'training', name: names.training, weekdays: training.weekdays || [] },
      { ...rest, key: 'rest', name: names.rest, weekdays: rest.weekdays || [] },
    ];
  }
  return WEEK_ORDER.map((w, i) => {
    const key = `wd${w}`;
    const existing = find(key);
    if (existing) return existing;
    return { key, name: names.weekday(w), weekdays: [w], targets: null, meals: i === 0 && !current.some((d) => d.key.startsWith('wd')) ? first.meals || [] : copyMeals(first.meals) };
  });
}

/** Client-side check matching the server's rules, so the coach sees problems before saving. Returns problem codes. */
export function validateContent(content) {
  const problems = [];
  const dts = content?.dayTypes || [];
  if (dts.length > LIMITS.dayTypes) problems.push('too_many_day_types');
  if (content?.dayMode === 'same' && dts.length !== 1) problems.push('same_needs_one');
  for (const dt of dts) {
    if (!String(dt.name || '').trim()) problems.push('day_type_name');
    if ((dt.meals || []).length > LIMITS.mealsPerDay) problems.push('too_many_meals');
    for (const m of dt.meals || []) {
      if (!String(m.name || '').trim()) problems.push('meal_name');
      if ((m.items || []).length > LIMITS.itemsPerMeal) problems.push('too_many_items');
      for (const it of m.items || []) {
        if (!(num(it.quantity) > 0)) problems.push('item_quantity');
        if ((it.alternatives || []).length > LIMITS.alternativesPerItem) problems.push('too_many_alternatives');
        for (const a of it.alternatives || []) if (!(num(a.quantity) > 0)) problems.push('item_quantity');
      }
    }
  }
  return [...new Set(problems)];
}

function cleanTargets(targets) {
  if (!targets) return null;
  const out = {};
  for (const k of TARGET_KEYS) out[k] = num(targets[k]);
  return out;
}

function itemPayload(item) {
  return {
    ...(item._id ? { _id: item._id } : {}),
    foodKind: item.foodKind,
    foodId: item.foodId,
    quantity: num(item.quantity) ?? 0,
    unitLabel: isGrams(item.unitLabel) ? 'g' : item.unitLabel,
  };
}

/** PATCH body `draft`: only what the server accepts (it recomputes names, grams and nutrients). */
export function draftPayload(content) {
  return {
    goal: content.goal,
    targets: cleanTargets(content.targets) || {},
    tolerancePct: num(content.tolerancePct) ?? 5,
    dayMode: content.dayMode,
    dayTypes: (content.dayTypes || []).map((dt) => ({
      key: dt.key,
      name: String(dt.name || '').trim(),
      weekdays: dt.weekdays || [],
      targets: dt.targets ? cleanTargets(dt.targets) : null,
      meals: (dt.meals || []).map((m) => ({
        ...(m._id ? { _id: m._id } : {}),
        name: String(m.name || '').trim(),
        time: m.time || null,
        notes: m.notes || '',
        items: (m.items || []).map((it) => ({
          ...itemPayload(it),
          alternatives: (it.alternatives || []).map(itemPayload),
        })),
      })),
    })),
  };
}

/** Keeps client-only serving info across a save, matching saved items to local ones by position. */
export function mergeServings(saved, local) {
  const dts = (saved?.dayTypes || []).map((dt, i) => ({
    ...dt,
    meals: (dt.meals || []).map((m, j) => ({
      ...m,
      items: (m.items || []).map((it, k) => {
        const li = local?.dayTypes?.[i]?.meals?.[j]?.items?.[k];
        const keep = li && li.foodId === String(it.foodId) ? { _servings: li._servings } : {};
        return {
          ...it,
          ...keep,
          alternatives: (it.alternatives || []).map((a, x) => {
            const la = li?.alternatives?.[x];
            return la && la.foodId === String(a.foodId) ? { ...a, _servings: la._servings } : a;
          }),
        };
      }),
    })),
  }));
  return { ...saved, dayTypes: dts };
}

/** Moves an array element; returns a new array. */
export function move(list, from, to) {
  if (to < 0 || to >= list.length) return list;
  const next = [...list];
  const [x] = next.splice(from, 1);
  next.splice(to, 0, x);
  return next;
}
