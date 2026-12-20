import { useEffect, useRef, useState } from 'react';
import { Check, Plus } from 'lucide-react';
import toast from 'react-hot-toast';
import { Btn, Modal, Select, Spinner, SearchInput } from '../../ui';
import ExerciseImage from '../../coach/ExerciseImage';
import { searchExercises } from '../../../api/endpoints';
import { useI18n } from '../../../i18n/useI18n';
import {
  MUSCLE_GROUPS, EQUIPMENT_TYPES, SPLIT_TAGS, exerciseNames, muscleGroupLabels, equipmentLabels, splitLabels, muscleLabels,
} from '../../../lib/exerciseForm';

/**
 * Picks exercises from the library for a plan day: search in Arabic or English, filter by muscle group,
 * equipment and training-day tag. Each click adds one exercise; the picker stays open until Done.
 * `remaining` is how many more the day can take.
 */
export default function ExercisePicker({ open, onClose, onPick, remaining }) {
  const { t, lang } = useI18n();
  const [query, setQuery] = useState('');
  const [debounced, setDebounced] = useState('');
  const [muscleGroup, setMuscleGroup] = useState('');
  const [equipment, setEquipment] = useState('');
  const [split, setSplit] = useState('');
  const [results, setResults] = useState(null);
  const [added, setAdded] = useState({});
  const requestRef = useRef(0);

  useEffect(() => {
    if (!open) return undefined;
    setAdded({});
    return undefined;
  }, [open]);

  useEffect(() => {
    const handle = setTimeout(() => setDebounced(query.trim()), 250);
    return () => clearTimeout(handle);
  }, [query]);

  useEffect(() => {
    if (!open) return;
    const id = ++requestRef.current;
    setResults(null);
    searchExercises({
      q: debounced || undefined, muscleGroup: muscleGroup || undefined, equipment: equipment || undefined,
      split: split || undefined, limit: 60,
    })
      .then((res) => { if (id === requestRef.current) setResults(res.data.exercises || []); })
      .catch(() => { if (id === requestRef.current) { setResults([]); toast.error(t('Search failed')); } });
  }, [open, debounced, muscleGroup, equipment, split, t]);

  const groupLabels = muscleGroupLabels(t);
  const equipLabels = equipmentLabels(t);
  const splits = splitLabels(t);
  const muscles = muscleLabels(t);

  const pick = (exercise) => {
    if (remaining <= 0) {
      toast.error(t('This day already has the most exercises it can take'));
      return;
    }
    onPick(exercise);
    setAdded((a) => ({ ...a, [`${exercise.kind}:${exercise.id}`]: (a[`${exercise.kind}:${exercise.id}`] || 0) + 1 }));
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('Add exercises')}
      size="lg"
      footer={<Btn onClick={onClose}>{t('Done')}</Btn>}
    >
      <div style={{ display: 'grid', gap: 10 }}>
        <SearchInput value={query} onChange={setQuery} placeholder={t('Search in Arabic or English, e.g. بنش or squat')} width="100%" />
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 8 }}>
          <Select clearable
            value={muscleGroup}
            onChange={(e) => setMuscleGroup(e.target.value)}
            options={[{ value: '', label: t('All muscles') }, ...MUSCLE_GROUPS.map((g) => ({ value: g, label: groupLabels[g] || g }))]}
          />
          <Select clearable
            value={equipment}
            onChange={(e) => setEquipment(e.target.value)}
            options={[{ value: '', label: t('All equipment') }, ...EQUIPMENT_TYPES.map((g) => ({ value: g, label: equipLabels[g] || g }))]}
          />
          <Select clearable
            value={split}
            onChange={(e) => setSplit(e.target.value)}
            options={[{ value: '', label: t('Any training day') }, ...SPLIT_TAGS.map((g) => ({ value: g, label: splits[g] || g }))]}
          />
        </div>
        <div style={{ fontSize: 12, color: 'var(--t3)' }}>{t('{count} more exercises fit in this day', { count: Math.max(remaining, 0) })}</div>
        <div style={{ display: 'grid', gap: 6, maxHeight: '55vh', overflowY: 'auto' }}>
          {results === null && <div style={{ display: 'flex', justifyContent: 'center', padding: 24 }}><Spinner /></div>}
          {results?.length === 0 && <div style={{ padding: 24, textAlign: 'center', color: 'var(--t3)', fontSize: 13 }}>{t('No exercises found')}</div>}
          {results?.map((exercise) => {
            const { title, subtitle } = exerciseNames(exercise, lang);
            const count = added[`${exercise.kind}:${exercise.id}`] || 0;
            return (
              <button
                key={`${exercise.kind}:${exercise.id}`}
                type="button"
                onClick={() => pick(exercise)}
                style={{
                  display: 'flex', gap: 10, alignItems: 'center', padding: 8, borderRadius: 8, cursor: 'pointer', width: '100%',
                  border: `1px solid ${count ? 'var(--green)' : 'var(--border)'}`, background: 'var(--card, #fff)', textAlign: 'start',
                  fontFamily: 'inherit',
                }}
              >
                <ExerciseImage image={exercise.thumbnail} alt={title} style={{ width: 52, height: 52, flexShrink: 0 }} />
                <span style={{ flex: 1, minWidth: 0, display: 'grid', gap: 2 }}>
                  <span style={{ fontSize: 14, fontWeight: 700, color: 'var(--t1)' }}>{title}</span>
                  <span style={{ fontSize: 12, color: 'var(--t3)' }}>
                    {[subtitle, muscles[exercise.primaryMuscle], equipLabels[exercise.equipmentType], exercise.kind === 'custom' ? t('Gym exercise') : null].filter(Boolean).join(' · ')}
                  </span>
                </span>
                <span style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 12, fontWeight: 700, color: count ? 'var(--green)' : 'var(--navy)', flexShrink: 0 }}>
                  {count ? <><Check size={14} /> {t('Added')}{count > 1 ? ` ×${count}` : ''}</> : <><Plus size={14} /> {t('Add')}</>}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </Modal>
  );
}
