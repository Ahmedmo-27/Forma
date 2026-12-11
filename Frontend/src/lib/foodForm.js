/**
 * Food form helpers for the coach Food Database page.
 * Same limits and maths as the backend (Backend/src/utils/foodNutrition.js and the custom food schema),
 * so the form warns before saving.
 */

/** Name in the UI language first, the other language as the subtitle. */
export function foodNames(food, lang) {
  const first = lang === 'ar' ? food.name.ar || food.name.en : food.name.en || food.name.ar;
  const second = lang === 'ar' ? food.name.en : food.name.ar;
  return { title: first || '—', subtitle: second && second !== first ? second : null };
}

export function round1(v) {
  return v == null || Number.isNaN(Number(v)) ? null : Math.round(Number(v) * 10) / 10;
}

export function macroCheck(p) {
  const protein = Number(p.protein) || 0;
  const carbs = Number(p.carbs) || 0;
  const fat = Number(p.fat) || 0;
  const kcal = Number(p.kcal);
  const estimated = protein * 4 + carbs * 4 + fat * 9;
  if (!Number.isFinite(kcal) || p.kcal === '' || estimated === 0) return null;
  const diff = Math.abs(kcal - estimated);
  return { estimated: Math.round(estimated), ok: diff <= Math.max(20, kcal * 0.15) };
}


export function emptyForm() {
  return {
    nameEn: '', nameAr: '', brand: '', category: 'other', sourceNote: '',
    per100g: { kcal: '', protein: '', carbs: '', fat: '', fiber: '', sugar: '', satFat: '', sodiumMg: '' },
    servings: [],
  };
}

export function formFromFood(food) {
  const str = (v) => (v == null ? '' : String(v));
  return {
    nameEn: food.name.en || '', nameAr: food.name.ar || '', brand: food.brand || '', category: food.category || 'other',
    sourceNote: food.sourceNote || '',
    per100g: Object.fromEntries(Object.entries({ ...emptyForm().per100g, ...food.per100g }).map(([k, v]) => [k, str(v)])),
    servings: food.servings.map((s) => ({ labelEn: s.label.en || '', labelAr: s.label.ar || '', grams: str(s.grams) })),
  };
}

export function payloadFromForm(form) {
  const num = (v) => (v === '' ? null : Number(v));
  return {
    name: { en: form.nameEn.trim() || null, ar: form.nameAr.trim() || null },
    brand: form.brand.trim() || null,
    category: form.category,
    sourceNote: form.sourceNote.trim() || null,
    per100g: Object.fromEntries(Object.entries(form.per100g).map(([k, v]) => [k, num(v)])),
    servings: form.servings
      .filter((s) => (s.labelEn.trim() || s.labelAr.trim()) && Number(s.grams) > 0)
      .map((s) => ({ label: { en: s.labelEn.trim() || null, ar: s.labelAr.trim() || null }, grams: Number(s.grams) })),
  };
}

export function formErrors(form, t) {
  const e = {};
  if (!form.nameEn.trim() && !form.nameAr.trim()) e.name = t('Give the food a name in English or Arabic');
  const p = form.per100g;
  for (const k of ['kcal', 'protein', 'carbs', 'fat']) {
    if (p[k] === '') e[k] = t('Required');
    else if (Number(p[k]) < 0) e[k] = t('Can\'t be negative');
  }
  if (!e.kcal && Number(p.kcal) > 950) e.kcal = t('At most 950 kcal per 100 g');
  const macroSum = (Number(p.protein) || 0) + (Number(p.carbs) || 0) + (Number(p.fat) || 0);
  if (macroSum > 101) e.fat = t('Protein, carbs and fat can\'t add up to more than 100 g');
  if (p.sugar !== '' && Number(p.sugar) > (Number(p.carbs) || 0) + 0.5) e.sugar = t('Can\'t be more than carbs');
  if (p.satFat !== '' && Number(p.satFat) > (Number(p.fat) || 0) + 0.5) e.satFat = t('Can\'t be more than fat');
  return e;
}
