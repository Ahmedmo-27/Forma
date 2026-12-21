import {
  Baby, Bike, Dumbbell, Flower2, Footprints, HandFist, Heart, Music, PersonStanding, Volleyball, Waves, Zap,
} from 'lucide-react';

// Icons a class can have in the member app. Keys match Backend/src/utils/classIcons.js; the app
// draws each key with its own icon set, so these are close matches, named the same way.
export const CLASS_ICONS = [
  { key: 'strength', label: 'Strength', Icon: Dumbbell },
  { key: 'cycling', label: 'Cycling', Icon: Bike },
  { key: 'yoga', label: 'Yoga', Icon: Flower2 },
  { key: 'boxing', label: 'Boxing', Icon: HandFist },
  { key: 'swimming', label: 'Swimming', Icon: Waves },
  { key: 'dance', label: 'Dance', Icon: Music },
  { key: 'running', label: 'Running', Icon: Footprints },
  { key: 'pilates', label: 'Pilates', Icon: PersonStanding },
  { key: 'kids', label: 'Kids', Icon: Baby },
  { key: 'cardio', label: 'Cardio', Icon: Heart },
  { key: 'hiit', label: 'HIIT', Icon: Zap },
  { key: 'sports', label: 'Sports', Icon: Volleyball },
];

// Same words as classIcon() in the app's schedule_tab.dart: what "Automatic" will show.
const RULES = [
  ['cycling', ['spin', 'cycl', 'bike', 'سبين', 'دراج']],
  ['yoga', ['yoga', 'stretch', 'mobility', 'يوجا', 'يوغا', 'إطالة', 'اطالة']],
  ['boxing', ['box', 'kick', 'mma', 'muay', 'fight', 'karate', 'بوكس', 'ملاكمة', 'كيك', 'كاراتيه']],
  ['swimming', ['swim', 'aqua', 'pool', 'سباحة', 'أكوا']],
  ['dance', ['zumba', 'dance', 'زومبا', 'رقص']],
  ['running', ['run', 'cardio', 'hiit', 'tabata', 'جري', 'كارديو']],
  ['pilates', ['pilates', 'core', 'بيلاتس', 'بيلاتيس']],
  ['kids', ['kid', 'junior', 'أطفال', 'اطفال']],
];

export function autoClassIcon(name, category) {
  const text = `${name || ''} ${category || ''}`.toLowerCase();
  const hit = RULES.find(([, words]) => words.some((w) => text.includes(w)));
  return hit ? hit[0] : 'strength';
}

export const classIconByKey = (key) => CLASS_ICONS.find((i) => i.key === key) || CLASS_ICONS[0];

