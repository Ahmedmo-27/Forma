import { describe, it, expect } from 'vitest';
import { macroCheck, formErrors, payloadFromForm, foodNames } from './foodForm.js';

const t = (s, vars) => (vars ? s.replace(/\{(\w+)\}/g, (_, k) => vars[k]) : s);
const form = (per100g = {}, extra = {}) => ({
  nameEn: '', nameAr: 'فول', brand: '', category: 'legumes', sourceNote: '', servings: [],
  per100g: { kcal: '110', protein: '7', carbs: '15', fat: '2', fiber: '', sugar: '', satFat: '', sodiumMg: '', ...per100g },
  ...extra,
});

describe('food form', () => {
  it('flags calories that do not match the macros, matching the backend tolerance', () => {
    expect(macroCheck({ kcal: '106', protein: '7', carbs: '15', fat: '2' }).ok).toBe(true);
    expect(macroCheck({ kcal: '300', protein: '7', carbs: '15', fat: '2' }).ok).toBe(false);
    expect(macroCheck({ kcal: '', protein: '7', carbs: '15', fat: '2' })).toBeNull();
  });

  it('requires a name and the four main values, and catches impossible numbers', () => {
    expect(formErrors(form(), t)).toEqual({});
    expect(formErrors(form({}, { nameAr: ' ' }), t).name).toBeTruthy();
    expect(formErrors(form({ protein: '' }), t).protein).toBe('Required');
    expect(formErrors(form({ protein: '60', carbs: '40', fat: '10' }), t).fat).toBeTruthy();
    expect(formErrors(form({ sugar: '20' }), t).sugar).toBeTruthy();
    expect(formErrors(form({ kcal: '1000' }), t).kcal).toBeTruthy();
  });

  it('sends numbers, nulls for blank optional values, and drops empty servings', () => {
    const payload = payloadFromForm(form({}, {
      servings: [{ labelEn: '', labelAr: 'طبق', grams: '200' }, { labelEn: '', labelAr: '', grams: '50' }],
    }));
    expect(payload.name).toEqual({ en: null, ar: 'فول' });
    expect(payload.per100g).toMatchObject({ kcal: 110, protein: 7, fiber: null });
    expect(payload.servings).toEqual([{ label: { en: null, ar: 'طبق' }, grams: 200 }]);
  });

  it('shows the name in the UI language first and the other as subtitle', () => {
    const food = { name: { en: 'Koshari', ar: 'كشري' } };
    expect(foodNames(food, 'ar')).toEqual({ title: 'كشري', subtitle: 'Koshari' });
    expect(foodNames({ name: { en: null, ar: 'كشري' } }, 'en')).toEqual({ title: 'كشري', subtitle: null });
  });
});
