import { describe, it, expect } from 'vitest';
import {
  itemNutrients, targetStatus, effectiveTargets, mealTotals, dayTypeTotals, publishWarnings, itemFromFood,
  withAmount, unitOptions, dayTypesForMode, copyMeals, validateContent, draftPayload, mergeServings, move,
  pctOfKcal, gramsFromPct, foodName,
} from './nutritionPlan';

const rice = {
  id: 'r1', kind: 'reference', name: { en: 'Rice, cooked', ar: 'أرز مطبوخ' },
  per100g: { kcal: 130, protein: 2.7, carbs: 28, fat: 0.3, fiber: 0.4 },
  servings: [{ label: { en: 'cup', ar: 'كوب' }, grams: 158 }],
};
const chicken = { id: 'c1', kind: 'custom', name: { en: 'Chicken breast', ar: null }, per100g: { kcal: 165, protein: 31, carbs: 0, fat: 3.6 }, servings: [] };
const names = { everyDay: 'Every day', training: 'Training', rest: 'Rest', weekday: (w) => `W${w}` };

describe('item maths (mirrors the backend)', () => {
  it('scales per-100 g values like nutritionMath.itemNutrients', () => {
    expect(itemNutrients(rice.per100g, 150)).toEqual({ kcal: 195, proteinG: 4.1, carbsG: 42, fatG: 0.5, fiberG: 0.6 });
  });

  it('builds an item from a food in a serving and recomputes on quantity / unit change', () => {
    const item = itemFromFood(rice, { quantity: 1, unitLabel: 'cup' });
    expect(item).toMatchObject({ foodKind: 'reference', foodId: 'r1', unitLabel: 'cup', grams: 158, kcal: 205 });
    const two = withAmount(item, { quantity: 2 });
    expect(two).toMatchObject({ grams: 316, kcal: 411 });
    const grams = withAmount(two, { unitLabel: 'g', quantity: 100 });
    expect(grams).toMatchObject({ unitLabel: 'g', grams: 100, kcal: 130 });
    expect(withAmount(grams, { unitLabel: 'cup', quantity: 1 }).grams).toBe(158);
  });

  it('falls back to grams for an unknown serving and keeps the unit of a saved item', () => {
    expect(itemFromFood(chicken, { unitLabel: 'piece' })).toMatchObject({ unitLabel: 'g', quantity: 100, grams: 100, kcal: 165 });
    const saved = { foodId: 'x', unitLabel: 'slice', quantity: 2, grams: 60, per100gSnapshot: { kcal: 250 } };
    expect(unitOptions(saved).map((u) => u.value)).toEqual(['g', 'slice']);
    expect(withAmount(saved, { quantity: 3 })).toMatchObject({ grams: 90, kcal: 225 });
  });

  it('% of kcal converts both ways', () => {
    expect(pctOfKcal('proteinG', 150, 2000)).toBe(30);
    expect(pctOfKcal('fatG', 67, 2000)).toBe(30);
    expect(gramsFromPct('carbsG', 40, 2000)).toBe(200);
    expect(gramsFromPct('fatG', 30, null)).toBeNull();
  });

  it('names follow the UI language with a fallback', () => {
    expect(foodName(rice.name, 'ar')).toBe('أرز مطبوخ');
    expect(foodName(chicken.name, 'ar')).toBe('Chicken breast');
    expect(foodName(rice.name, 'en')).toBe('Rice, cooked');
  });
});

describe('totals and targets', () => {
  const content = {
    tolerancePct: 10,
    targets: { kcal: 600, proteinG: 50, carbsG: 50, fatG: 10 },
    dayTypes: [
      { key: 'training', name: 'Training', meals: [{ name: 'Lunch', items: [{ ...itemFromFood(rice, { quantity: 200 }), alternatives: [itemFromFood(chicken, { quantity: 500 })] }, itemFromFood(chicken, { quantity: 200 })] }] },
      { key: 'rest', name: 'Rest', targets: { kcal: 330 }, meals: [{ name: 'Lunch', items: [itemFromFood(chicken, { quantity: 200 })] }] },
    ],
  };

  it('status bands: on / near / off', () => {
    expect(targetStatus(2050, 2000, 5).status).toBe('on');
    expect(targetStatus(1850, 2000, 5).status).toBe('near');
    expect(targetStatus(2400, 2000, 5).status).toBe('off');
    expect(targetStatus(1, 0)).toBeNull();
  });

  it('meal and day totals ignore alternatives; day targets override plan targets', () => {
    expect(mealTotals(content.dayTypes[0].meals[0]).kcal).toBe(590);
    const training = dayTypeTotals(content, content.dayTypes[0]);
    expect(training.vsTargets.kcal.status).toBe('on');
    expect(training.offTargets).toContain('fatG');
    expect(effectiveTargets(content.targets, content.dayTypes[1].targets)).toMatchObject({ kcal: 330, proteinG: 50 });
    expect(dayTypeTotals(content, content.dayTypes[1]).vsTargets.kcal.status).toBe('on');
  });

  it('publish warnings list day types outside tolerance', () => {
    const w = publishWarnings(content);
    expect(w.map((x) => x.key)).toEqual(['training', 'rest']);
    expect(publishWarnings({ ...content, targets: {}, dayTypes: [{ key: 'a', name: 'A', meals: [] }] })).toEqual([]);
  });
});

describe('day modes', () => {
  const meals = [{ _id: 'm1', name: 'Lunch', items: [{ _id: 'i1', foodId: 'r1', quantity: 1 }] }];
  const same = [{ key: 'all', name: 'Every day', weekdays: [0, 1, 2, 3, 4, 5, 6], meals }];

  it('same → training/rest copies the meals into rest without ids', () => {
    const next = dayTypesForMode('training_rest', same, names);
    expect(next.map((d) => d.key)).toEqual(['training', 'rest']);
    expect(next[0].meals[0]._id).toBe('m1');
    expect(next[1].meals[0]._id).toBeUndefined();
    expect(next[1].meals[0].items[0]._id).toBeUndefined();
  });

  it('→ per weekday gives seven day types, one weekday each, Saturday first', () => {
    const next = dayTypesForMode('per_weekday', same, names);
    expect(next).toHaveLength(7);
    expect(next[0]).toMatchObject({ key: 'wd6', weekdays: [6], name: 'W6' });
    expect(new Set(next.flatMap((d) => d.weekdays)).size).toBe(7);
  });

  it('→ same keeps the first day type', () => {
    const next = dayTypesForMode('same', dayTypesForMode('training_rest', same, names), names);
    expect(next).toHaveLength(1);
    expect(next[0]).toMatchObject({ key: 'all', name: 'Every day' });
    expect(next[0].meals[0]._id).toBe('m1');
  });

  it('copyMeals strips ids deeply', () => {
    expect(JSON.stringify(copyMeals(meals))).not.toContain('_id');
  });
});

describe('validation and payload', () => {
  it('reports the same problems the server rejects', () => {
    const many = (n, f) => Array.from({ length: n }, f);
    expect(validateContent({ dayMode: 'same', dayTypes: [] })).toContain('same_needs_one');
    expect(validateContent({ dayMode: 'per_weekday', dayTypes: many(8, (_, i) => ({ key: `d${i}`, name: 'x', meals: [] })) })).toContain('too_many_day_types');
    expect(validateContent({ dayMode: 'same', dayTypes: [{ key: 'a', name: '', meals: many(9, () => ({ name: 'm', items: [] })) }] })).toEqual(['day_type_name', 'too_many_meals']);
    expect(validateContent({ dayMode: 'same', dayTypes: [{ key: 'a', name: 'A', meals: [{ name: 'm', items: [{ quantity: 0, alternatives: [] }] }] }] })).toEqual(['item_quantity']);
    expect(validateContent({ dayMode: 'same', dayTypes: [{ key: 'a', name: 'A', meals: [{ name: 'm', items: [] }] }] })).toEqual([]);
  });

  it('sends only what the server accepts', () => {
    const item = { _id: 'i1', ...itemFromFood(rice, { quantity: 1, unitLabel: 'cup' }), alternatives: [itemFromFood(chicken, { quantity: 50 })] };
    const body = draftPayload({
      goal: 'fat_loss', targets: { kcal: '2000', proteinG: '' }, tolerancePct: '', dayMode: 'same',
      dayTypes: [{ key: 'all', name: ' Every day ', weekdays: [], meals: [{ _id: 'm1', name: 'Lunch', time: '', notes: '', items: [item] }] }],
    });
    expect(body.targets).toMatchObject({ kcal: 2000, proteinG: null });
    expect(body.tolerancePct).toBe(5);
    expect(body.dayTypes[0].name).toBe('Every day');
    expect(body.dayTypes[0].meals[0]).toEqual({
      _id: 'm1', name: 'Lunch', time: null, notes: '',
      items: [{ _id: 'i1', foodKind: 'reference', foodId: 'r1', quantity: 1, unitLabel: 'cup', alternatives: [{ foodKind: 'custom', foodId: 'c1', quantity: 50, unitLabel: 'g' }] }],
    });
  });

  it('keeps serving info across a save', () => {
    const local = { dayTypes: [{ meals: [{ items: [{ foodId: 'r1', _servings: rice.servings, alternatives: [] }] }] }] };
    const saved = { dayTypes: [{ key: 'all', meals: [{ items: [{ foodId: 'r1', grams: 158, alternatives: [] }] }] }] };
    expect(mergeServings(saved, local).dayTypes[0].meals[0].items[0]._servings).toEqual(rice.servings);
  });

  it('move reorders and ignores out-of-range moves', () => {
    expect(move([1, 2, 3], 0, 1)).toEqual([2, 1, 3]);
    expect(move([1, 2, 3], 0, -1)).toEqual([1, 2, 3]);
  });
});
