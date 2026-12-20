import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import toast from 'react-hot-toast';
import { Dumbbell, Plus, Pencil, Archive, RotateCcw, ExternalLink, Link2, Cpu, ImagePlus, Trash2 } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import usePageTitle from '../../hooks/usePageTitle';
import Layout from '../../components/Layout';
import {
  PageHeader, Card, Spinner, EmptyState, Btn, Input, Select, Modal, Tabs, FilterTabs, SearchInput, Switch, Alert,
  Textarea, Checkbox, Pagination,
} from '../../components/ui';
import {
  searchExercises, getExercise, getCustomExercises, getExerciseDevices, createCustomExercise, updateCustomExercise,
  archiveCustomExercise, setExerciseDevices, getExerciseEquipment, uploadExerciseImage, deleteExerciseImage,
} from '../../api/endpoints';
import MuscleMap from '../../components/coach/MuscleMap';
import { readyForUpload } from '../../lib/shrinkImage';
import { uploadHint } from '../../lib/validation';
import ExerciseImage from '../../components/coach/ExerciseImage';
import { useI18n } from '../../i18n/useI18n';
import { useFormat } from '../../i18n/useFormat';
import {
  MUSCLES, MOVEMENTS, EQUIPMENT_TYPES, TRACKING_TYPES, LEVELS, CATEGORIES, SPLIT_TAGS, EQUIPMENT_KINDS, MAX_IMAGES,
  muscleLabels, movementLabels, equipmentLabels, trackingLabels, levelLabels, categoryLabels, mechanicLabels,
  splitLabels, equipmentKindLabels, equipmentName, inLanguage, exerciseNames,
  emptyExerciseForm, formFromExercise, payloadFromExerciseForm, exerciseFormErrors,
} from '../../lib/exerciseForm';

const MANAGER_ROLES = new Set(['Head Coach', 'Owner', 'General Manager']);
const SEARCH_DELAY_MS = 250;

function useDebounced(value, delay) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(id);
  }, [value, delay]);
  return debounced;
}

function Chip({ children, color = 'var(--t3)' }) {
  return (
    <span style={{
      fontSize: 10, fontWeight: 700, padding: '2px 7px', borderRadius: 10, whiteSpace: 'nowrap',
      color, border: `1px solid color-mix(in srgb, ${color} 40%, transparent)`,
      background: `color-mix(in srgb, ${color} 8%, transparent)`,
    }}>{children}</span>
  );
}

/** The exercise's equipment: the catalog name when it has one, else the broad type. */
function equipmentText(exercise, catalog, t, lang) {
  const item = exercise.equipmentKey ? catalog?.get(exercise.equipmentKey) : null;
  return item ? equipmentName(item, lang) : equipmentLabels(t)[exercise.equipmentType];
}

function ExerciseRow({ exercise, onOpen, actions, catalog }) {
  const { t, lang } = useI18n();
  const { title, subtitle } = exerciseNames(exercise, lang);
  const muscles = muscleLabels(t);
  const devices = exercise.devices || [];
  return (
    <div
      onClick={() => onOpen(exercise)}
      style={{
        display: 'flex', alignItems: 'center', gap: 12, padding: '12px 18px',
        borderBottom: '1px solid var(--border)', cursor: 'pointer', opacity: exercise.archived ? 0.55 : 1,
      }}
      onMouseEnter={(e) => { e.currentTarget.style.background = 'var(--bg)'; }}
      onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; }}
    >
      <ExerciseImage image={exercise.thumbnail} alt="" style={{ width: 56, height: 56, flexShrink: 0, border: '1px solid var(--border)' }} />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--t1)' }}>{title}</span>
          {exercise.kind === 'custom' && <Chip color="var(--navy)">{t('Gym exercise')}</Chip>}
          {exercise.archived && <span style={{ fontSize: 11, color: 'var(--t4)' }}>{t('Archived')}</span>}
        </div>
        {subtitle && <div style={{ fontSize: 11, color: 'var(--t4)', marginTop: 2 }}>{subtitle}</div>}
      </div>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end', flexShrink: 0, maxWidth: '45%' }}>
        <Chip color="var(--blue)">{muscles[exercise.primaryMuscle]}</Chip>
        <Chip>{equipmentText(exercise, catalog, t, lang)}</Chip>
        {devices.length > 0 && (
          <Chip color="var(--green)">{t('{count} machines', { count: devices.length })}</Chip>
        )}
      </div>
      {actions && <div onClick={(e) => e.stopPropagation()} style={{ display: 'flex', gap: 6 }}>{actions}</div>}
    </div>
  );
}

// ── Machines ─────────────────────────────────────────────────────────────────

function DevicePicker({ exercise, onClose, onSaved }) {
  const { t, lang } = useI18n();
  const [devices, setDevices] = useState(null);
  const [selected, setSelected] = useState(() => new Set((exercise.devices || []).map((d) => d.id)));
  const [filter, setFilter] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    getExerciseDevices()
      .then((res) => setDevices(res.data.devices || []))
      .catch(() => { toast.error(t('Failed to load the gym\'s machines')); setDevices([]); });
  }, [t]);

  const groups = useMemo(() => {
    const q = filter.trim().toLowerCase();
    const map = new Map();
    for (const d of devices || []) {
      if (q && !d.title.toLowerCase().includes(q)) continue;
      const key = d.locationName || t('Branch');
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(d);
    }
    return [...map.entries()];
  }, [devices, filter, t]);

  const toggle = (id) => setSelected((s) => {
    const next = new Set(s);
    if (next.has(id)) next.delete(id);
    else if (next.size < 20) next.add(id);
    else toast.error(t('At most 20 machines per exercise'));
    return next;
  });

  const save = async () => {
    setSaving(true);
    try {
      const res = await setExerciseDevices(exercise.kind, exercise.id, [...selected]);
      toast.success(t('Machines saved'));
      onSaved(res.data.devices || []);
    } catch (err) {
      toast.error(err?.response?.data?.message || t('Failed to save machines'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={t('Machines for {name}', { name: exerciseNames(exercise, lang).title })}
      footer={(
        <>
          <Btn variant="outline" onClick={onClose}>{t('Cancel')}</Btn>
          <Btn onClick={save} disabled={saving || devices === null}>{saving ? t('Saving…') : t('Save')}</Btn>
        </>
      )}
    >
      {devices === null ? (
        <div style={{ display: 'flex', justifyContent: 'center', padding: 40 }}><Spinner /></div>
      ) : devices.length === 0 ? (
        <EmptyState icon={Cpu} message={t('No machines yet')} sub={t('Machines come from the maintenance checklist. Add the gym\'s machines there first.')} />
      ) : (
        <div style={{ display: 'grid', gap: 14 }}>
          <div style={{ fontSize: 12, color: 'var(--t3)' }}>
            {t('Pick the machines in your gym that fit this exercise. The workout builder will suggest them.')}
          </div>
          <SearchInput value={filter} onChange={setFilter} placeholder={t('Filter machines')} width="100%" />
          {groups.map(([branch, items]) => (
            <div key={branch}>
              <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--t4)', marginBottom: 6 }}>{branch}</div>
              <div style={{ display: 'grid', gap: 8 }}>
                {items.map((d) => (
                  <Checkbox key={d.id} id={`dev-${d.id}`} label={d.title} checked={selected.has(d.id)} onChange={() => toggle(d.id)} />
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </Modal>
  );
}

// ── Detail ───────────────────────────────────────────────────────────────────

function PhotoStrip({ images, title }) {
  const { t } = useI18n();
  const [active, setActive] = useState(0);
  const positions = { start: t('Start position'), end: t('End position'), demo: t('Demo') };
  if (!images.length) return null;
  const current = images[Math.min(active, images.length - 1)];
  return (
    <div style={{ display: 'grid', gap: 8 }}>
      <div style={{ position: 'relative' }}>
        <ExerciseImage image={current} alt={title} fit="contain" style={{ width: '100%', height: 300, border: '1px solid var(--border)' }} />
        <span style={{
          position: 'absolute', insetInlineStart: 8, top: 8, fontSize: 11, fontWeight: 700, padding: '2px 8px', borderRadius: 10,
          background: 'color-mix(in srgb, var(--navy) 85%, transparent)', color: '#fff',
        }}>{positions[current.position] || positions.demo}</span>
      </div>
      {images.length > 1 && (
        <div style={{ display: 'flex', gap: 8 }}>
          {images.map((image, i) => (
            <button
              key={image.url}
              type="button"
              onClick={() => setActive(i)}
              aria-label={positions[image.position] || positions.demo}
              aria-pressed={i === active}
              style={{ padding: 0, border: `2px solid ${i === active ? 'var(--navy)' : 'var(--border)'}`, borderRadius: 10, cursor: 'pointer', background: 'none' }}
            >
              <ExerciseImage image={image} alt="" style={{ width: 72, height: 54 }} />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function PictureManager({ exercise, onChange }) {
  const { t } = useI18n();
  const inputRef = useRef(null);
  const [position, setPosition] = useState('demo');
  const [busy, setBusy] = useState(false);
  const uploads = exercise.images.filter((i) => i.source === 'upload');
  const full = exercise.images.length >= MAX_IMAGES;

  const upload = async (picked) => {
    if (!picked) return;
    const { file, error } = await readyForUpload(picked, 'photo');
    if (error) {
      toast.error(error);
      if (inputRef.current) inputRef.current.value = '';
      return;
    }
    setBusy(true);
    try {
      const res = await uploadExerciseImage(exercise.id, file, position);
      toast.success(t('Picture added'));
      onChange(res.data.exercise);
    } catch (err) {
      toast.error(err?.response?.data?.message || t('Failed to upload the picture'));
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  const remove = async (image) => {
    setBusy(true);
    try {
      const file = decodeURIComponent(image.url.split('/').pop());
      const res = await deleteExerciseImage(exercise.id, file);
      toast.success(t('Picture removed'));
      onChange(res.data.exercise);
    } catch (err) {
      toast.error(err?.response?.data?.message || t('Failed to remove the picture'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ display: 'grid', gap: 10 }}>
      <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--t2)' }}>{t('Pictures')}</div>
      <div style={{ fontSize: 12, color: 'var(--t3)' }}>
        {t('Add photos of the start and end of the movement, or of the machine, so members see exactly what to do. Up to {count} pictures.', { count: MAX_IMAGES })}
        {' '}{uploadHint('photo')}
      </div>
      {uploads.length > 0 && (
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          {uploads.map((image) => (
            <div key={image.url} style={{ position: 'relative' }}>
              <ExerciseImage image={image} alt="" style={{ width: 96, height: 72, border: '1px solid var(--border)' }} />
              <button
                type="button"
                onClick={() => remove(image)}
                disabled={busy}
                aria-label={t('Remove picture')}
                style={{
                  position: 'absolute', top: 4, insetInlineEnd: 4, border: 'none', borderRadius: 6, padding: 4, cursor: 'pointer',
                  background: 'color-mix(in srgb, var(--red) 90%, transparent)', color: '#fff', display: 'flex',
                }}
              ><Trash2 size={12} /></button>
            </div>
          ))}
        </div>
      )}
      {!full && (
        <div style={{ display: 'flex', gap: 10, alignItems: 'flex-end', flexWrap: 'wrap' }}>
          <Select label={t('This picture shows')} value={position} onChange={(e) => setPosition(e.target.value)} fieldStyle={{ width: 200, marginBottom: 0 }}>
            <option value="start">{t('Start position')}</option>
            <option value="end">{t('End position')}</option>
            <option value="demo">{t('The exercise or machine')}</option>
          </Select>
          <input ref={inputRef} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => upload(e.target.files?.[0])} />
          <Btn variant="outline" onClick={() => inputRef.current?.click()} disabled={busy}>
            <ImagePlus size={14} /> {busy ? t('Uploading…') : t('Upload a picture')}
          </Btn>
        </div>
      )}
    </div>
  );
}

function EquipmentCard({ equipment }) {
  const { t, lang } = useI18n();
  if (!equipment) return null;
  return (
    <div style={{ display: 'flex', gap: 12, alignItems: 'center', padding: 10, border: '1px solid var(--border)', borderRadius: 10 }}>
      <ExerciseImage image={equipment.image} alt={equipmentName(equipment, lang)} style={{ width: 72, height: 72, flexShrink: 0 }} />
      <div style={{ display: 'grid', gap: 2 }}>
        <span style={{ fontSize: 11, color: 'var(--t4)' }}>{t('Equipment')}</span>
        <span style={{ fontSize: 14, fontWeight: 700, color: 'var(--t1)' }}>{equipmentName(equipment, lang)}</span>
        <span style={{ fontSize: 11, color: 'var(--t3)' }}>{equipmentKindLabels(t)[equipment.kind]}</span>
      </div>
    </div>
  );
}

function SectionTitle({ children }) {
  return <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--t2)', marginBottom: 6 }}>{children}</div>;
}

function ExerciseDetailModal({ exercise: summary, onClose, onEdit, canEdit, onDevicesChanged, onChanged }) {
  const { t, lang } = useI18n();
  const [exercise, setExercise] = useState(null);
  const [pickingDevices, setPickingDevices] = useState(false);

  useEffect(() => {
    let alive = true;
    getExercise(summary.kind, summary.id)
      .then((res) => { if (alive) setExercise(res.data.exercise); })
      .catch(() => { toast.error(t('Failed to load exercise')); onClose(); });
    return () => { alive = false; };
  }, [summary, onClose, t]);

  const { title, subtitle } = exerciseNames(summary, lang);
  const muscles = muscleLabels(t);
  const sep = lang === 'ar' ? '، ' : ', ';
  const cues = exercise ? inLanguage(exercise.cues, lang) : [];
  const steps = exercise ? inLanguage(exercise.instructions, lang) : [];
  const stepsTranslated = exercise ? (lang === 'ar' ? exercise.instructions.ar.length > 0 : exercise.instructions.en.length > 0) : true;
  const aliases = exercise ? [...exercise.aliases.ar, ...exercise.aliases.en] : [];
  const days = splitLabels(t);
  const facts = exercise ? [
    [t('Main muscle'), muscles[exercise.primaryMuscle]],
    [t('Also works'), exercise.secondaryMuscles.map((m) => muscles[m]).join(sep) || '—'],
    [t('Movement'), movementLabels(t)[exercise.movement]],
    [t('Equipment'), exercise.equipment ? equipmentName(exercise.equipment, lang) : equipmentLabels(t)[exercise.equipmentType]],
    [t('Type'), categoryLabels(t)[exercise.category]],
    ...(exercise.mechanic ? [[t('Joints'), mechanicLabels(t)[exercise.mechanic]]] : []),
    [t('Sets record'), trackingLabels(t)[exercise.trackingType]],
    [t('Level'), levelLabels(t)[exercise.level]],
    [t('One side at a time'), exercise.unilateral ? t('Yes') : t('No')],
  ] : [];
  const update = (next) => {
    setExercise((e) => ({ ...next, devices: next.devices || e.devices }));
    onChanged?.(next);
  };

  return (
    <>
      <Modal
        open
        onClose={onClose}
        title={title}
        size="lg"
        footer={exercise && canEdit(exercise) ? <Btn variant="outline" onClick={() => onEdit(exercise)}><Pencil size={14} /> {t('Edit')}</Btn> : null}
      >
        {!exercise ? (
          <div style={{ display: 'flex', justifyContent: 'center', padding: 40 }}><Spinner /></div>
        ) : (
          <div style={{ display: 'grid', gap: 16 }}>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', fontSize: 12, color: 'var(--t3)' }}>
              {subtitle && <span>{subtitle}</span>}
              {exercise.kind === 'custom'
                ? <Chip color="var(--navy)">{t('Gym exercise')}</Chip>
                : <Chip color="var(--blue)">{t('Forma library')}</Chip>}
            </div>
            {aliases.length > 0 && (
              <div style={{ fontSize: 12, color: 'var(--t3)' }}>{t('Also called: {names}', { names: aliases.join(sep) })}</div>
            )}

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 18, alignItems: 'start' }}>
              {exercise.images.length > 0 ? (
                <PhotoStrip images={exercise.images} title={title} />
              ) : (
                <div style={{ display: 'grid', placeItems: 'center', height: 200, border: '1px dashed var(--border)', borderRadius: 10, fontSize: 12, color: 'var(--t4)', textAlign: 'center', padding: 16 }}>
                  {t('No photos for this exercise yet.')}
                </div>
              )}
              <div style={{ display: 'grid', gap: 12 }}>
                <MuscleMap primaryMuscle={exercise.primaryMuscle} secondaryMuscles={exercise.secondaryMuscles} />
                <EquipmentCard equipment={exercise.equipment} />
              </div>
            </div>

            {exercise.splitTags.length > 0 && (
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                <span style={{ fontSize: 12, color: 'var(--t4)' }}>{t('Fits:')}</span>
                {exercise.splitTags.map((tag) => <Chip key={tag} color="var(--navy)">{days[tag]}</Chip>)}
              </div>
            )}

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '8px 18px' }}>
              {facts.map(([label, value]) => (
                <div key={label} style={{ display: 'flex', justifyContent: 'space-between', gap: 10, fontSize: 13, borderBottom: '1px solid var(--border)', padding: '6px 0' }}>
                  <span style={{ color: 'var(--t4)' }}>{label}</span>
                  <span style={{ fontWeight: 600, color: 'var(--t1)', textAlign: 'end' }}>{value}</span>
                </div>
              ))}
            </div>

            {steps.length > 0 && (
              <div>
                <SectionTitle>{t('How to do it')}</SectionTitle>
                {!stepsTranslated && (
                  <div style={{ fontSize: 11, color: 'var(--t4)', marginBottom: 6 }}>{t('Steps are only in English for now.')}</div>
                )}
                <ol dir={stepsTranslated ? undefined : 'ltr'} style={{ margin: 0, paddingInlineStart: 20, fontSize: 13, color: 'var(--t2)', display: 'grid', gap: 5, lineHeight: 1.5 }}>
                  {steps.map((step, i) => <li key={i}>{step}</li>)}
                </ol>
              </div>
            )}

            {cues.length > 0 && (
              <div>
                <SectionTitle>{t('Coaching cues')}</SectionTitle>
                <ul style={{ margin: 0, paddingInlineStart: 18, fontSize: 13, color: 'var(--t2)', display: 'grid', gap: 3 }}>
                  {cues.map((c, i) => <li key={i}>{c}</li>)}
                </ul>
              </div>
            )}

            {exercise.mediaUrl && (
              <a href={exercise.mediaUrl} target="_blank" rel="noreferrer noopener" style={{ fontSize: 12, color: 'var(--blue)', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                {t('Watch demo')} <ExternalLink size={12} />
              </a>
            )}

            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--t2)' }}>{t('Machines in this gym')}</span>
                <Btn size="sm" variant="outline" onClick={() => setPickingDevices(true)}><Link2 size={13} /> {t('Link machines')}</Btn>
              </div>
              {exercise.devices.length === 0 ? (
                <div style={{ fontSize: 12, color: 'var(--t4)' }}>{t('No machines linked yet.')}</div>
              ) : (
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {exercise.devices.map((d) => <Chip key={d.id} color="var(--green)">{d.title}</Chip>)}
                </div>
              )}
            </div>

            {exercise.kind === 'custom' && canEdit(exercise) && <PictureManager exercise={exercise} onChange={update} />}

            {exercise.kind === 'custom' ? (
              <div style={{ fontSize: 12, color: 'var(--t4)' }}>{t('Added by {name} for this gym.', { name: exercise.createdByName || t('a coach') })}</div>
            ) : (
              <div style={{ fontSize: 11, color: 'var(--t4)' }}>
                {exercise.mediaSource === 'free-exercise-db' ? t('Photos and steps: free-exercise-db (public domain).') : null}
                {exercise.reviewStatus === 'needs_review' && exercise.name.ar ? ` ${t('Arabic name not yet reviewed.')}` : null}
              </div>
            )}
          </div>
        )}
      </Modal>
      {pickingDevices && exercise && (
        <DevicePicker
          exercise={exercise}
          onClose={() => setPickingDevices(false)}
          onSaved={(devices) => {
            setPickingDevices(false);
            setExercise((e) => ({ ...e, devices }));
            onDevicesChanged(exercise, devices);
          }}
        />
      )}
    </>
  );
}

// ── Add / edit form ──────────────────────────────────────────────────────────

function ExerciseFormModal({ exercise, onClose, onSaved, equipmentList }) {
  const { t, lang } = useI18n();
  const [form, setForm] = useState(() => (exercise ? formFromExercise(exercise) : emptyExerciseForm()));
  const [touched, setTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [similar, setSimilar] = useState(null);
  const muscles = muscleLabels(t);

  const errors = exerciseFormErrors(form, t);
  const set = (key, value) => setForm((f) => ({ ...f, [key]: value }));
  const toggleSecondary = (m) => setForm((f) => ({
    ...f,
    secondaryMuscles: f.secondaryMuscles.includes(m) ? f.secondaryMuscles.filter((x) => x !== m) : [...f.secondaryMuscles, m],
  }));

  const save = async (force = false) => {
    setTouched(true);
    if (Object.keys(errors).length) return;
    setSaving(true);
    try {
      const payload = payloadFromExerciseForm(form);
      const res = exercise ? await updateCustomExercise(exercise.id, payload) : await createCustomExercise(payload, { force });
      toast.success(exercise ? t('Exercise updated') : t('Exercise added'));
      onSaved(res.data.exercise);
    } catch (err) {
      const data = err?.response?.data;
      if (err?.response?.status === 409 && data?.code === 'EXERCISE_EXISTS') setSimilar(data.similar || []);
      else toast.error(data?.message || t('Failed to save exercise'));
    } finally {
      setSaving(false);
    }
  };

  const err = (k) => (touched ? errors[k] : undefined);
  const options = (keys, labels) => keys.map((k) => <option key={k} value={k}>{labels[k]}</option>);

  return (
    <Modal
      open
      onClose={onClose}
      title={exercise ? t('Edit exercise') : t('Add an exercise')}
      size="lg"
      footer={(
        <>
          <Btn variant="outline" onClick={onClose}>{t('Cancel')}</Btn>
          <Btn onClick={() => save(false)} disabled={saving}>{saving ? t('Saving…') : t('Save')}</Btn>
        </>
      )}
    >
      <div style={{ display: 'grid', gap: 14 }}>
        {similar && (
          <Alert type="warning">
            <div style={{ display: 'grid', gap: 8 }}>
              <span>{t('An exercise with this name already exists. Use it instead of adding a copy?')}</span>
              {similar.map((s) => (
                <span key={s.id} style={{ fontWeight: 600 }}>
                  {exerciseNames(s, lang).title} · {muscles[s.primaryMuscle]} · {s.kind === 'custom' ? t('Gym exercise') : t('Forma library')}
                </span>
              ))}
              <div><Btn size="sm" variant="outline" onClick={() => save(true)} disabled={saving}>{t('Add it anyway')}</Btn></div>
            </div>
          </Alert>
        )}

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
          <Input label={t('Name (Arabic)')} dir="rtl" value={form.nameAr} onChange={(e) => set('nameAr', e.target.value)} error={err('name')} maxLength={160} />
          <Input label={t('Name (English)')} dir="ltr" value={form.nameEn} onChange={(e) => set('nameEn', e.target.value)} maxLength={160} />
          <Input
            label={t('Other names (Arabic, comma-separated)')}
            dir="rtl"
            placeholder={t('e.g. هامر رو، تجديف جهاز')}
            value={form.aliasesAr}
            onChange={(e) => set('aliasesAr', e.target.value)}
          />
          <Input label={t('Other names (English)')} dir="ltr" value={form.aliasesEn} onChange={(e) => set('aliasesEn', e.target.value)} />
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 12 }}>
          <Select label={t('Main muscle')} value={form.primaryMuscle} onChange={(e) => set('primaryMuscle', e.target.value)}>
            {options(MUSCLES, muscles)}
          </Select>
          <Select label={t('Movement')} value={form.movement} onChange={(e) => set('movement', e.target.value)}>
            {options(MOVEMENTS, movementLabels(t))}
          </Select>
          <Select clearable
            label={t('Equipment')}
            value={form.equipmentKey}
            onChange={(e) => {
              const item = equipmentList.find((q) => q.slug === e.target.value);
              setForm((f) => ({ ...f, equipmentKey: e.target.value, equipmentType: item ? item.equipmentType : f.equipmentType }));
            }}
          >
            <option value="">{t('Not in the list')}</option>
            <EquipmentOptions list={equipmentList} />
          </Select>
          {!form.equipmentKey && (
            <Select label={t('Equipment type')} value={form.equipmentType} onChange={(e) => set('equipmentType', e.target.value)}>
              {options(EQUIPMENT_TYPES, equipmentLabels(t))}
            </Select>
          )}
          <Select label={t('Type')} value={form.category} onChange={(e) => set('category', e.target.value)}>
            {options(CATEGORIES, categoryLabels(t))}
          </Select>
          <Select label={t('Sets record')} value={form.trackingType} onChange={(e) => set('trackingType', e.target.value)}>
            {options(TRACKING_TYPES, trackingLabels(t))}
          </Select>
          <Select label={t('Level')} value={form.level} onChange={(e) => set('level', e.target.value)}>
            {options(LEVELS, levelLabels(t))}
          </Select>
        </div>
        <Switch label={t('One side at a time (left and right counted separately)')} checked={form.unilateral} onChange={(v) => set('unilateral', v)} />

        <div>
          <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--t2)', marginBottom: 8 }}>{t('Also works (optional)')}</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {MUSCLES.filter((m) => m !== form.primaryMuscle).map((m) => {
              const on = form.secondaryMuscles.includes(m);
              return (
                <button
                  key={m}
                  type="button"
                  onClick={() => toggleSecondary(m)}
                  aria-pressed={on}
                  style={{
                    fontSize: 12, padding: '4px 10px', borderRadius: 14, cursor: 'pointer',
                    border: `1px solid ${on ? 'var(--navy)' : 'var(--border)'}`,
                    background: on ? 'color-mix(in srgb, var(--navy) 10%, transparent)' : 'transparent',
                    color: on ? 'var(--navy)' : 'var(--t3)', fontWeight: on ? 700 : 500,
                  }}
                >{muscles[m]}</button>
              );
            })}
          </div>
          {err('secondaryMuscles') && <div style={{ fontSize: 12, color: 'var(--red)', marginTop: 4 }}>{err('secondaryMuscles')}</div>}
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
          <Textarea label={t('Coaching cues in Arabic (one per line)')} dir="rtl" value={form.cuesAr} onChange={(e) => set('cuesAr', e.target.value)} error={err('cues')} />
          <Textarea label={t('Coaching cues in English (one per line)')} dir="ltr" value={form.cuesEn} onChange={(e) => set('cuesEn', e.target.value)} />
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
          <Textarea label={t('How to do it in Arabic (one step per line)')} dir="rtl" value={form.instructionsAr} onChange={(e) => set('instructionsAr', e.target.value)} error={err('instructions')} rows={5} />
          <Textarea label={t('How to do it in English (one step per line)')} dir="ltr" value={form.instructionsEn} onChange={(e) => set('instructionsEn', e.target.value)} rows={5} />
        </div>
        {!exercise && (
          <div style={{ fontSize: 12, color: 'var(--t3)' }}>{t('After saving, open the exercise to add photos of the movement.')}</div>
        )}
        <Input
          label={t('Demo video link (optional)')}
          dir="ltr"
          placeholder={t('https://…')}
          value={form.mediaUrl}
          onChange={(e) => set('mediaUrl', e.target.value)}
          error={err('mediaUrl')}
          maxLength={500}
        />
      </div>
    </Modal>
  );
}

// ── Equipment catalog ────────────────────────────────────────────────────────

/** <option>s for the catalog, grouped by kind. */
function EquipmentOptions({ list }) {
  const { t, lang } = useI18n();
  const kinds = equipmentKindLabels(t);
  return EQUIPMENT_KINDS.map((kind) => {
    const items = list.filter((q) => q.kind === kind);
    if (!items.length) return null;
    return (
      <optgroup key={kind} label={kinds[kind]}>
        {items.map((q) => <option key={q.slug} value={q.slug}>{equipmentName(q, lang)}</option>)}
      </optgroup>
    );
  });
}

function EquipmentCatalog({ list, loading, onPick }) {
  const { t, lang } = useI18n();
  const kinds = equipmentKindLabels(t);
  const [filter, setFilter] = useState('');
  const q = filter.trim().toLowerCase();
  const visible = list.filter((item) => !q || [item.name.en, item.name.ar].some((n) => n && n.toLowerCase().includes(q)));
  if (loading) return <div style={{ display: 'flex', justifyContent: 'center', padding: 50 }}><Spinner /></div>;
  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
        <SearchInput value={filter} onChange={setFilter} placeholder={t('Find a machine, e.g. leg press or سميث')} width={340} />
        <span style={{ fontSize: 12, color: 'var(--t3)' }}>{t('Pick a machine to see every exercise done on it.')}</span>
      </div>
      {EQUIPMENT_KINDS.map((kind) => {
        const items = visible.filter((item) => item.kind === kind);
        if (!items.length) return null;
        return (
          <div key={kind}>
            <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--t3)', marginBottom: 8 }}>{kinds[kind]}</div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(170px, 1fr))', gap: 10 }}>
              {items.map((item) => (
                <button
                  key={item.slug}
                  type="button"
                  onClick={() => onPick(item)}
                  style={{
                    display: 'grid', gap: 6, padding: 8, textAlign: 'start', cursor: 'pointer',
                    border: '1px solid var(--border)', borderRadius: 12, background: 'transparent',
                  }}
                >
                  <ExerciseImage image={item.image} alt={equipmentName(item, lang)} style={{ width: '100%', height: 110 }} />
                  <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--t1)' }}>{equipmentName(item, lang)}</span>
                  {item.exerciseCount > 0 && (
                    <span style={{ fontSize: 11, color: 'var(--t4)' }}>{t('{count} exercises', { count: item.exerciseCount })}</span>
                  )}
                </button>
              ))}
            </div>
          </div>
        );
      })}
      {visible.length === 0 && <EmptyState icon={Cpu} message={t('No equipment found')} />}
    </div>
  );
}

// ── Page ─────────────────────────────────────────────────────────────────────

export default function CoachExercises() {
  const { t } = useI18n();
  const { fmtNumber } = useFormat();
  usePageTitle(t('Exercise Library'));
  const { user } = useAuth();
  const isManager = MANAGER_ROLES.has(user?.role);
  const muscles = muscleLabels(t);
  const days = splitLabels(t);
  const categories = categoryLabels(t);
  const levels = levelLabels(t);

  const [tab, setTab] = useState('library');
  const [query, setQuery] = useState('');
  const [muscle, setMuscle] = useState('');
  const [split, setSplit] = useState('');
  const [equipmentKey, setEquipmentKey] = useState('');
  const [category, setCategory] = useState('');
  const [level, setLevel] = useState('');
  const [withPhotos, setWithPhotos] = useState(false);
  const [kind, setKind] = useState('');
  const [equipmentList, setEquipmentList] = useState([]);
  const [loadingEquipment, setLoadingEquipment] = useState(true);
  const catalog = useMemo(() => new Map(equipmentList.map((q) => [q.slug, q])), [equipmentList]);

  useEffect(() => {
    getExerciseEquipment()
      .then((res) => setEquipmentList(res.data.equipment || []))
      .catch(() => toast.error(t('Failed to load the equipment list')))
      .finally(() => setLoadingEquipment(false));
  }, [t]);
  const debouncedQuery = useDebounced(query.trim(), SEARCH_DELAY_MS);
  const [results, setResults] = useState({ exercises: [], total: 0 });
  const [pageSize, setPageSize] = useState(50);
  // The page belongs to one search: a new query, filter or page size starts again at page 1 without an extra request.
  const searchKey = [debouncedQuery, muscle, split, equipmentKey, category, level, withPhotos, kind, pageSize].join('|');
  const [paging, setPaging] = useState({ key: searchKey, page: 1 });
  const page = paging.key === searchKey ? paging.page : 1;
  const goToPage = (p) => { setPaging({ key: searchKey, page: p }); window.scrollTo({ top: 0, behavior: 'smooth' }); };
  const [searching, setSearching] = useState(false);
  const requestRef = useRef(0);

  const [custom, setCustom] = useState([]);
  const [loadingCustom, setLoadingCustom] = useState(false);
  const [mineOnly, setMineOnly] = useState(false);
  const [showArchived, setShowArchived] = useState(false);

  const [detail, setDetail] = useState(null);
  const [editing, setEditing] = useState(null); // null | 'new' | exercise

  const canEdit = useCallback(
    (e) => e.kind === 'custom' && (isManager || e.createdBy === String(user?._id)),
    [isManager, user],
  );

  // With no text and no filter the whole library is listed page by page (the gym's own and the popular ones first), so coaches can browse.
  useEffect(() => {
    if (tab !== 'library') return;
    const id = ++requestRef.current;
    setSearching(true);
    searchExercises({
      q: debouncedQuery || undefined, muscle: muscle || undefined, split: split || undefined,
      equipmentKey: equipmentKey || undefined, category: category || undefined, level: level || undefined,
      hasImages: withPhotos ? 'true' : undefined, kind: kind || undefined, limit: pageSize, page,
    })
      .then((res) => { if (id === requestRef.current) setResults(res.data); })
      .catch(() => { if (id === requestRef.current) toast.error(t('Search failed')); })
      .finally(() => { if (id === requestRef.current) setSearching(false); });
  }, [tab, debouncedQuery, muscle, split, equipmentKey, category, level, withPhotos, kind, pageSize, page, t]);

  const loadCustom = useCallback(async () => {
    setLoadingCustom(true);
    try {
      const res = await getCustomExercises({ mine: mineOnly ? 'true' : undefined, includeArchived: showArchived ? 'true' : undefined });
      setCustom(res.data.exercises || []);
    } catch {
      toast.error(t('Failed to load the gym\'s exercises'));
    } finally {
      setLoadingCustom(false);
    }
  }, [mineOnly, showArchived, t]);

  useEffect(() => { if (tab === 'custom') loadCustom(); }, [tab, loadCustom]);

  const toggleArchived = async (e) => {
    try {
      if (e.archived) await updateCustomExercise(e.id, { archived: false });
      else await archiveCustomExercise(e.id);
      toast.success(e.archived ? t('Exercise restored') : t('Exercise archived'));
      loadCustom();
    } catch (err) {
      toast.error(err?.response?.data?.message || t('Failed to save exercise'));
    }
  };

  const replaceInLists = (id, patch) => {
    setResults((r) => ({ ...r, exercises: r.exercises.map((e) => (e.id === id ? { ...e, ...patch } : e)) }));
    setCustom((list) => list.map((e) => (e.id === id ? { ...e, ...patch } : e)));
  };

  const onSaved = (saved) => {
    setEditing(null);
    setDetail(null);
    if (tab === 'custom') loadCustom();
    else if (saved) replaceInLists(saved.id, saved);
  };

  const kindOptions = useMemo(() => [
    { value: '', label: t('All') },
    { value: 'reference', label: t('Forma library') },
    { value: 'custom', label: t('Gym exercises') },
  ], [t]);

  const filtered = Boolean(debouncedQuery || muscle || split || equipmentKey || category || level || withPhotos || kind);
  const clearFilters = () => {
    setQuery(''); setMuscle(''); setSplit(''); setEquipmentKey(''); setCategory(''); setLevel(''); setWithPhotos(false); setKind('');
  };

  return (
    <Layout>
      <PageHeader title={t('Exercise Library')}>
        <Btn onClick={() => setEditing('new')}><Plus size={15} /> {t('Add an exercise')}</Btn>
      </PageHeader>

      <div className="page-wrap" style={{ paddingTop: 12, paddingBottom: 32 }}>
        <Tabs
          tabs={[
            { id: 'library', label: t('All exercises') },
            { id: 'custom', label: t('Gym exercises') },
            { id: 'equipment', label: t('Equipment') },
          ]}
          active={tab}
          onChange={setTab}
        />

        {tab === 'library' ? (
          <>
            <div style={{ display: 'grid', gap: 10, marginBottom: 14 }}>
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
                <SearchInput value={query} onChange={setQuery} placeholder={t('Search in Arabic or English, e.g. بنش or squat')} width={340} />
              </div>
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
                <Select clearable aria-label={t('Training day')} value={split} onChange={(e) => setSplit(e.target.value)} fieldStyle={{ width: 170, marginBottom: 0 }}>
                  <option value="">{t('Any training day')}</option>
                  {SPLIT_TAGS.map((s) => <option key={s} value={s}>{days[s]}</option>)}
                </Select>
                <Select clearable aria-label={t('Muscle')} value={muscle} onChange={(e) => setMuscle(e.target.value)} fieldStyle={{ width: 160, marginBottom: 0 }}>
                  <option value="">{t('All muscles')}</option>
                  {MUSCLES.map((m) => <option key={m} value={m}>{muscles[m]}</option>)}
                </Select>
                <Select clearable aria-label={t('Equipment')} value={equipmentKey} onChange={(e) => setEquipmentKey(e.target.value)} fieldStyle={{ width: 200, marginBottom: 0 }}>
                  <option value="">{t('All equipment')}</option>
                  <EquipmentOptions list={equipmentList} />
                </Select>
                <Select clearable aria-label={t('Type')} value={category} onChange={(e) => setCategory(e.target.value)} fieldStyle={{ width: 150, marginBottom: 0 }}>
                  <option value="">{t('All types')}</option>
                  {CATEGORIES.map((c) => <option key={c} value={c}>{categories[c]}</option>)}
                </Select>
                <Select clearable aria-label={t('Level')} value={level} onChange={(e) => setLevel(e.target.value)} fieldStyle={{ width: 140, marginBottom: 0 }}>
                  <option value="">{t('All levels')}</option>
                  {LEVELS.map((l) => <option key={l} value={l}>{levels[l]}</option>)}
                </Select>
                <Switch label={t('With photos only')} checked={withPhotos} onChange={setWithPhotos} />
                {filtered && <Btn size="sm" variant="outline" onClick={clearFilters}>{t('Clear filters')}</Btn>}
              </div>
              <FilterTabs options={kindOptions} active={kind} onChange={setKind} />
            </div>

            <Card noPad>
              {searching && results.exercises.length === 0 ? (
                <div style={{ display: 'flex', justifyContent: 'center', padding: 50 }}><Spinner /></div>
              ) : results.exercises.length === 0 ? (
                <EmptyState icon={Dumbbell} message={t('No exercises found')} sub={filtered ? t('Try a shorter word or another filter, or add the exercise yourself.') : undefined} />
              ) : (
                <>
                  <div style={{ padding: '10px 18px', fontSize: 12, color: 'var(--t4)', borderBottom: '1px solid var(--border)', display: 'flex', justifyContent: 'space-between' }}>
                    <span>
                      {t('{count} exercises', { count: fmtNumber(results.total) })}
                    </span>
                    {searching && <Spinner size="sm" />}
                  </div>
                  {results.exercises.map((e) => <ExerciseRow key={`${e.kind}:${e.id}`} exercise={e} onOpen={setDetail} catalog={catalog} />)}
                  <Pagination
                    page={page}
                    totalPages={Math.ceil(results.total / pageSize)}
                    total={results.total}
                    pageSize={pageSize}
                    pageSizeOptions={[25, 50, 100]}
                    onPageChange={goToPage}
                    onPageSizeChange={setPageSize}
                  />
                </>
              )}
            </Card>
          </>
        ) : tab === 'equipment' ? (
          <EquipmentCatalog
            list={equipmentList}
            loading={loadingEquipment}
            onPick={(item) => { clearFilters(); setEquipmentKey(item.slug); setTab('library'); }}
          />
        ) : (
          <>
            <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap', marginBottom: 14 }}>
              <Switch label={t('Only exercises I added')} checked={mineOnly} onChange={setMineOnly} />
              <Switch label={t('Show archived')} checked={showArchived} onChange={setShowArchived} />
            </div>
            <Card noPad>
              {loadingCustom ? (
                <div style={{ display: 'flex', justifyContent: 'center', padding: 50 }}><Spinner /></div>
              ) : custom.length === 0 ? (
                <EmptyState icon={Dumbbell} message={t('No gym exercises yet')} sub={t('Exercises your coaches add appear here and in search, for every coach in the gym.')} />
              ) : (
                custom.map((e) => (
                  <ExerciseRow
                    key={e.id}
                    exercise={e}
                    onOpen={setDetail}
                    catalog={catalog}
                    actions={canEdit(e) ? (
                      <>
                        <Btn size="sm" variant="outline" onClick={() => setEditing(e)}><Pencil size={13} /></Btn>
                        <Btn size="sm" variant="outline" onClick={() => toggleArchived(e)}>
                          {e.archived ? <RotateCcw size={13} /> : <Archive size={13} />}
                        </Btn>
                      </>
                    ) : null}
                  />
                ))
              )}
            </Card>
          </>
        )}
      </div>

      {detail && (
        <ExerciseDetailModal
          exercise={detail}
          onClose={() => setDetail(null)}
          canEdit={canEdit}
          onEdit={(e) => { setDetail(null); setEditing(e); }}
          onDevicesChanged={(e, devices) => replaceInLists(e.id, { devices })}
          onChanged={(e) => replaceInLists(e.id, { thumbnail: e.thumbnail, imageCount: e.imageCount })}
        />
      )}
      {editing && (
        <ExerciseFormModal
          exercise={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={onSaved}
          equipmentList={equipmentList}
        />
      )}
    </Layout>
  );
}
