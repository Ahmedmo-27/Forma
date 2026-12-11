import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  MUSCLES, MOVEMENTS, EQUIPMENT_TYPES, TRACKING_TYPES, LEVELS, CATEGORIES, MECHANICS, MUSCLE_GROUPS, BODY_REGIONS,
  SPLIT_TAGS, EQUIPMENT_KINDS, MAX_IMAGES, inLanguage,
  emptyExerciseForm, formFromExercise, payloadFromExerciseForm, exerciseFormErrors, exerciseNames,
} from './exerciseForm.js';

const t = (s) => s;

describe('exercise form', () => {
  it('uses the same lists as the backend model', () => {
    const src = fs.readFileSync(path.resolve(__dirname, '../../../Backend/src/models/exerciseSchemas.js'), 'utf8');
    const listOf = (name) => JSON.parse(src.match(new RegExp(`const ${name} = (\\[[\\s\\S]*?\\]);`))[1].replace(/,\s*\]/, ']'));
    expect(MUSCLES).toEqual(listOf('MUSCLES'));
    expect(MOVEMENTS).toEqual(listOf('MOVEMENTS'));
    expect(EQUIPMENT_TYPES).toEqual(listOf('EQUIPMENT_TYPES'));
    expect(TRACKING_TYPES).toEqual(listOf('TRACKING_TYPES'));
    expect(LEVELS).toEqual(listOf('LEVELS'));
    expect(CATEGORIES).toEqual(listOf('CATEGORIES'));
    expect(MECHANICS).toEqual(listOf('MECHANICS'));
    expect(MAX_IMAGES).toBe(Number(src.match(/const MAX_IMAGES = (\d+);/)[1]));
    const backend = (file) => fs.readFileSync(path.resolve(__dirname, `../../../Backend/src/${file}`), 'utf8');
    const listIn = (file, name) => JSON.parse(backend(file).match(new RegExp(`const ${name} = (\\[[\\s\\S]*?\\]);`))[1].replace(/,\s*\]/, ']'));
    expect(MUSCLE_GROUPS).toEqual(listIn('utils/exerciseTaxonomy.js', 'MUSCLE_GROUPS'));
    expect(BODY_REGIONS).toEqual(listIn('utils/exerciseTaxonomy.js', 'BODY_REGIONS'));
    expect(SPLIT_TAGS).toEqual(listIn('utils/exerciseTaxonomy.js', 'SPLIT_TAGS'));
    expect(EQUIPMENT_KINDS).toEqual(listIn('models/ReferenceEquipment.js', 'EQUIPMENT_KINDS'));
  });

  it('shows steps in the UI language, falling back to the other one', () => {
    expect(inLanguage({ en: ['Grip the bar'], ar: [] }, 'ar')).toEqual(['Grip the bar']);
    expect(inLanguage({ en: ['Grip the bar'], ar: ['امسك البار'] }, 'ar')).toEqual(['امسك البار']);
    expect(inLanguage(undefined, 'en')).toEqual([]);
  });

  it('sends equipment, category and technique steps', () => {
    const payload = payloadFromExerciseForm({
      ...emptyExerciseForm(), nameEn: 'Row', equipmentKey: 'row_machine', category: 'strength',
      instructionsEn: 'Sit tall\n\nPull to the ribs',
    });
    expect(payload).toMatchObject({ equipmentKey: 'row_machine', category: 'strength', instructions: { en: ['Sit tall', 'Pull to the ribs'], ar: [] } });
    expect(payloadFromExerciseForm({ ...emptyExerciseForm(), nameEn: 'Row' }).equipmentKey).toBeNull();
  });

  it('requires a name and an https video link', () => {
    expect(exerciseFormErrors({ ...emptyExerciseForm(), nameAr: 'تجديف' }, t)).toEqual({});
    expect(exerciseFormErrors(emptyExerciseForm(), t).name).toBeTruthy();
    expect(exerciseFormErrors({ ...emptyExerciseForm(), nameEn: 'Row', mediaUrl: 'http://x.com' }, t).mediaUrl).toBeTruthy();
  });

  it('splits aliases on Arabic and Latin commas, cues on lines, and drops the primary from secondaries', () => {
    const payload = payloadFromExerciseForm({
      ...emptyExerciseForm(), nameAr: 'تجديف هامر', aliasesAr: 'هامر رو، تجديف جهاز, رو',
      primaryMuscle: 'lats', secondaryMuscles: ['lats', 'biceps'], cuesEn: 'Chest up\n\n Squeeze ',
    });
    expect(payload.aliases.ar).toEqual(['هامر رو', 'تجديف جهاز', 'رو']);
    expect(payload.secondaryMuscles).toEqual(['biceps']);
    expect(payload.cues.en).toEqual(['Chest up', 'Squeeze']);
    expect(payload.name).toEqual({ en: null, ar: 'تجديف هامر' });
    expect(payload.mediaUrl).toBeNull();
  });

  it('round-trips an exercise through the form', () => {
    const exercise = {
      name: { en: 'Leg Press', ar: 'دفع الرجلين' }, aliases: { ar: ['ليج برس'], en: [] }, primaryMuscle: 'quads',
      secondaryMuscles: ['glutes'], movement: 'squat', equipmentType: 'machine', trackingType: 'reps_weight',
      level: 'beginner', unilateral: false, cues: { ar: [], en: ['Knees out'] }, mediaUrl: null,
    };
    const { name, aliases, cues, primaryMuscle, secondaryMuscles } = payloadFromExerciseForm(formFromExercise(exercise));
    expect({ name, aliases, cues, primaryMuscle, secondaryMuscles }).toEqual({
      name: exercise.name, aliases: exercise.aliases, cues: exercise.cues, primaryMuscle: 'quads', secondaryMuscles: ['glutes'],
    });
  });

  it('shows the UI language name first', () => {
    expect(exerciseNames({ name: { en: 'Plank', ar: 'بلانك' } }, 'ar')).toEqual({ title: 'بلانك', subtitle: 'Plank' });
    expect(exerciseNames({ name: { en: null, ar: 'بلانك' } }, 'en')).toEqual({ title: 'بلانك', subtitle: null });
  });
});
