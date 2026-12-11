/** Translated labels for the nutrition plan builder. */

export function goalLabels(t) {
  return {
    fat_loss: t('Fat loss'),
    hypertrophy: t('Muscle gain'),
    strength: t('Strength'),
    endurance: t('Endurance'),
    general: t('General health'),
    mobility: t('Mobility'),
  };
}

export function activityLabels(t) {
  return {
    sedentary: t('Sedentary (little or no exercise)'),
    light: t('Light (1–3 sessions a week)'),
    moderate: t('Moderate (3–5 sessions a week)'),
    active: t('Active (6–7 sessions a week)'),
    very_active: t('Very active (hard training + physical job)'),
  };
}

export function dayModeLabels(t) {
  return {
    same: t('Same every day'),
    training_rest: t('Training / rest days'),
    per_weekday: t('Per weekday'),
  };
}

export function weekdayName(t, w) {
  return [t('Sunday'), t('Monday'), t('Tuesday'), t('Wednesday'), t('Thursday'), t('Friday'), t('Saturday')][w];
}

/** Short nutrient labels with units. */
export function nutrientLabels(t) {
  return {
    kcal: t('kcal'),
    proteinG: t('Protein'),
    carbsG: t('Carbs'),
    fatG: t('Fat'),
    fiberG: t('Fiber'),
    waterL: t('Water'),
  };
}

export function nutrientUnit(t, key) {
  if (key === 'kcal') return t('kcal');
  if (key === 'waterL') return t('L');
  return t('g');
}

export function problemMessages(t) {
  return {
    too_many_day_types: t('A plan can have at most 7 day types.'),
    same_needs_one: t('"Same every day" needs exactly one day type.'),
    day_type_name: t('Every day type needs a name.'),
    too_many_meals: t('A day type can have at most 8 meals.'),
    meal_name: t('Every meal needs a name.'),
    too_many_items: t('A meal can have at most 25 foods.'),
    item_quantity: t('Every food needs a quantity above 0.'),
    too_many_alternatives: t('A food can have at most 5 alternatives.'),
  };
}
