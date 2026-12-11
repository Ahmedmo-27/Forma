/**
 * Exercise form helpers and labels for the coach Exercise Library page.
 * The lists match Backend/src/models/exerciseSchemas.js; the form refuses what the API would refuse.
 */

export const MUSCLES = [
  'chest', 'upper_back', 'lats', 'lower_back', 'traps', 'front_delts', 'side_delts', 'rear_delts',
  'biceps', 'triceps', 'forearms', 'abs', 'obliques', 'glutes', 'quads', 'hamstrings', 'adductors',
  'abductors', 'calves', 'neck', 'full_body', 'cardio',
];
export const MOVEMENTS = ['push', 'pull', 'squat', 'hinge', 'lunge', 'carry', 'core', 'cardio', 'mobility', 'full_body'];
export const EQUIPMENT_TYPES = [
  'barbell', 'dumbbell', 'machine', 'cable', 'smith', 'kettlebell', 'bodyweight', 'band', 'ez_bar',
  'trap_bar', 'plate', 'medicine_ball', 'trx', 'cardio_machine', 'other',
];
export const TRACKING_TYPES = ['reps_weight', 'reps', 'time', 'distance_time'];
export const LEVELS = ['beginner', 'intermediate', 'advanced'];
export const CATEGORIES = ['strength', 'stretching', 'cardio', 'plyometrics', 'powerlifting', 'olympic_weightlifting', 'strongman'];
export const MECHANICS = ['compound', 'isolation'];
// Worked out by the backend (utils/exerciseTaxonomy.js); used only as filters.
export const MUSCLE_GROUPS = ['chest', 'back', 'shoulders', 'arms', 'core', 'legs', 'neck', 'full_body', 'cardio'];
export const BODY_REGIONS = ['upper', 'lower', 'core', 'full_body'];
export const SPLIT_TAGS = [
  'push', 'pull', 'legs', 'upper', 'lower', 'full_body', 'chest', 'back', 'shoulders', 'arms', 'core', 'cardio', 'stretching',
];
// Matches Backend/src/models/ReferenceEquipment.js.
export const EQUIPMENT_KINDS = ['free_weight', 'bench_rack', 'machine', 'cable', 'cardio', 'bodyweight', 'accessory'];
export const MAX_IMAGES = 6;

export function muscleLabels(t) {
  return {
    chest: t('Chest'), upper_back: t('Upper back'), lats: t('Lats'), lower_back: t('Lower back'), traps: t('Traps'),
    front_delts: t('Front delts'), side_delts: t('Side delts'), rear_delts: t('Rear delts'), biceps: t('Biceps'),
    triceps: t('Triceps'), forearms: t('Forearms'), abs: t('Abs'), obliques: t('Obliques'), glutes: t('Glutes'),
    quads: t('Quads'), hamstrings: t('Hamstrings'), adductors: t('Adductors'), abductors: t('Abductors'),
    calves: t('Calves'), neck: t('Neck'), full_body: t('Full body'), cardio: t('Cardio'),
  };
}

export function movementLabels(t) {
  return {
    push: t('Push'), pull: t('Pull'), squat: t('Squat'), hinge: t('Hinge'), lunge: t('Lunge'), carry: t('Carry'),
    core: t('Core'), cardio: t('Cardio'), mobility: t('Mobility'), full_body: t('Full body'),
  };
}

export function equipmentLabels(t) {
  return {
    barbell: t('Barbell'), dumbbell: t('Dumbbell'), machine: t('Machine'), cable: t('Cable'), smith: t('Smith machine'),
    kettlebell: t('Kettlebell'), bodyweight: t('Bodyweight'), band: t('Resistance band'), ez_bar: t('EZ bar'),
    trap_bar: t('Trap bar'), plate: t('Plate'), medicine_ball: t('Medicine ball'), trx: t('TRX'),
    cardio_machine: t('Cardio machine'), other: t('Other'),
  };
}

export function trackingLabels(t) {
  return {
    reps_weight: t('Reps × weight'), reps: t('Reps only'), time: t('Time'), distance_time: t('Distance & time'),
  };
}

export function levelLabels(t) {
  return { beginner: t('Beginner'), intermediate: t('Intermediate'), advanced: t('Advanced') };
}

export function categoryLabels(t) {
  return {
    strength: t('Strength'), stretching: t('Stretching'), cardio: t('Cardio'), plyometrics: t('Plyometrics'),
    powerlifting: t('Powerlifting'), olympic_weightlifting: t('Olympic lifting'), strongman: t('Strongman'),
  };
}

export function mechanicLabels(t) {
  return { compound: t('Compound (several joints)'), isolation: t('Isolation (one joint)') };
}

export function muscleGroupLabels(t) {
  return {
    chest: t('Chest'), back: t('Back'), shoulders: t('Shoulders'), arms: t('Arms'), core: t('Core'), legs: t('Legs'),
    neck: t('Neck'), full_body: t('Full body'), cardio: t('Cardio'),
  };
}

export function bodyRegionLabels(t) {
  return { upper: t('Upper body'), lower: t('Lower body'), core: t('Core'), full_body: t('Full body') };
}

/** Training-day tags, worded as the day a coach plans: "Pull day", "Back day", "Upper body"... */
export function splitLabels(t) {
  return {
    push: t('Push day'), pull: t('Pull day'), legs: t('Leg day'), upper: t('Upper body'), lower: t('Lower body'),
    full_body: t('Full body'), chest: t('Chest day'), back: t('Back day'), shoulders: t('Shoulder day'),
    arms: t('Arm day'), core: t('Core / abs'), cardio: t('Cardio'), stretching: t('Stretching & mobility'),
  };
}

export function equipmentKindLabels(t) {
  return {
    free_weight: t('Free weights'), bench_rack: t('Benches & racks'), machine: t('Machines'), cable: t('Cable stations'),
    cardio: t('Cardio machines'), bodyweight: t('Bodyweight stations'), accessory: t('Accessories'),
  };
}

/** A catalog item's name in the UI language. */
export function equipmentName(item, lang) {
  if (!item) return '';
  return (lang === 'ar' ? item.name.ar || item.name.en : item.name.en || item.name.ar) || '';
}

/** Steps or cues in the UI language, falling back to the other one. */
export function inLanguage(pair, lang) {
  if (!pair) return [];
  const first = lang === 'ar' ? pair.ar : pair.en;
  const second = lang === 'ar' ? pair.en : pair.ar;
  return first?.length ? first : second || [];
}

/** Name in the UI language first, the other language as the subtitle. */
export function exerciseNames(exercise, lang) {
  const first = lang === 'ar' ? exercise.name.ar || exercise.name.en : exercise.name.en || exercise.name.ar;
  const second = lang === 'ar' ? exercise.name.en : exercise.name.ar;
  return { title: first || '—', subtitle: second && second !== first ? second : null };
}

const lines = (text) => text.split('\n').map((s) => s.trim()).filter(Boolean);
const list = (text) => text.split(/[,،]/).map((s) => s.trim()).filter(Boolean);

export function emptyExerciseForm() {
  return {
    nameEn: '', nameAr: '', aliasesAr: '', aliasesEn: '',
    primaryMuscle: 'chest', secondaryMuscles: [], movement: 'push', equipmentType: 'machine',
    trackingType: 'reps_weight', level: 'beginner', unilateral: false, equipmentKey: '', category: 'strength',
    cuesAr: '', cuesEn: '', instructionsAr: '', instructionsEn: '', mediaUrl: '',
  };
}

export function formFromExercise(e) {
  return {
    nameEn: e.name.en || '', nameAr: e.name.ar || '',
    aliasesAr: (e.aliases?.ar || []).join('، '), aliasesEn: (e.aliases?.en || []).join(', '),
    primaryMuscle: e.primaryMuscle, secondaryMuscles: [...(e.secondaryMuscles || [])], movement: e.movement,
    equipmentType: e.equipmentType, trackingType: e.trackingType || 'reps_weight', level: e.level || 'beginner',
    unilateral: Boolean(e.unilateral), equipmentKey: e.equipmentKey || '', category: e.category || 'strength',
    cuesAr: (e.cues?.ar || []).join('\n'), cuesEn: (e.cues?.en || []).join('\n'),
    instructionsAr: (e.instructions?.ar || []).join('\n'), instructionsEn: (e.instructions?.en || []).join('\n'),
    mediaUrl: e.mediaUrl || '',
  };
}

export function payloadFromExerciseForm(form) {
  return {
    name: { en: form.nameEn.trim() || null, ar: form.nameAr.trim() || null },
    aliases: { ar: list(form.aliasesAr).slice(0, 10), en: list(form.aliasesEn).slice(0, 10) },
    primaryMuscle: form.primaryMuscle,
    // The primary muscle is never also a secondary one.
    secondaryMuscles: form.secondaryMuscles.filter((m) => m !== form.primaryMuscle).slice(0, 6),
    movement: form.movement,
    equipmentType: form.equipmentType,
    trackingType: form.trackingType,
    level: form.level,
    unilateral: Boolean(form.unilateral),
    equipmentKey: form.equipmentKey || null,
    category: form.category,
    cues: { ar: lines(form.cuesAr).slice(0, 8), en: lines(form.cuesEn).slice(0, 8) },
    instructions: { ar: lines(form.instructionsAr).slice(0, 15), en: lines(form.instructionsEn).slice(0, 15) },
    mediaUrl: form.mediaUrl.trim() || null,
  };
}

export function exerciseFormErrors(form, t) {
  const e = {};
  if (!form.nameEn.trim() && !form.nameAr.trim()) e.name = t('Give the exercise a name in English or Arabic');
  const url = form.mediaUrl.trim();
  if (url && !/^https:\/\/\S+$/i.test(url)) e.mediaUrl = t('Use an https:// link');
  if (form.secondaryMuscles.filter((m) => m !== form.primaryMuscle).length > 6) e.secondaryMuscles = t('At most 6 secondary muscles');
  if ([...lines(form.cuesAr), ...lines(form.cuesEn)].some((c) => c.length > 200)) e.cues = t('Keep each cue under 200 characters');
  const steps = [lines(form.instructionsAr), lines(form.instructionsEn)];
  if (steps.some((s) => s.length > 15)) e.instructions = t('At most 15 steps');
  else if (steps.flat().some((s) => s.length > 600)) e.instructions = t('Keep each step under 600 characters');
  return e;
}
