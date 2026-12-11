import { useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { Search, Plus, ArrowLeft } from 'lucide-react';
import { Btn, Modal, Input, Select, Spinner, Alert } from '../../ui';
import { searchFoods, createCustomFood } from '../../../api/endpoints';
import FoodSearchHint from './FoodSearchHint';
import { useI18n } from '../../../i18n/useI18n';
import { emptyForm, payloadFromForm, formErrors } from '../../../lib/foodForm';
import { itemFromFood, foodName, servingLabel, round1 } from '../../../lib/nutritionPlan';

function useDebounced(value, delay) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setV(value), delay);
    return () => clearTimeout(id);
  }, [value, delay]);
  return v;
}

function MacroLine({ n }) {
  const { t } = useI18n();
  return (
    <span style={{ fontSize: 12, color: 'var(--t3)' }}>
      {n.kcal} {t('kcal')} · {t('P')} {n.proteinG} · {t('C')} {n.carbsG} · {t('F')} {n.fatG}
    </span>
  );
}

/** Quick custom food (per 100 g), for foods missing from the database. */
function QuickAddFood({ initialName, onCreated, onBack }) {
  const { t, lang } = useI18n();
  const [form, setForm] = useState(() => ({ ...emptyForm(), [lang === 'ar' ? 'nameAr' : 'nameEn']: initialName || '' }));
  const [touched, setTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [similar, setSimilar] = useState(null);
  const errors = formErrors(form, t);
  const setN = (k, v) => setForm((f) => ({ ...f, per100g: { ...f.per100g, [k]: v } }));

  const save = async (force = false) => {
    setTouched(true);
    if (Object.keys(errors).length) return;
    setSaving(true);
    try {
      const res = await createCustomFood(payloadFromForm(form), { force });
      toast.success(t('Food added'));
      onCreated(res.data.food);
    } catch (err) {
      const data = err?.response?.data;
      if (err?.response?.status === 409 && data?.code === 'FOOD_EXISTS') setSimilar(data.similar || []);
      else toast.error(data?.message || t('Failed to save food'));
    } finally {
      setSaving(false);
    }
  };

  const err = (k) => (touched ? errors[k] : undefined);
  const nutrient = (k, label) => (
    <Input key={k} label={label} type="number" min="0" step="0.1" inputMode="decimal" value={form.per100g[k]} onChange={(e) => setN(k, e.target.value)} error={err(k)} />
  );

  return (
    <div style={{ display: 'grid', gap: 10 }}>
      <div style={{ fontSize: 13, color: 'var(--t3)' }}>{t('Add the food from its label or recipe. Values are per 100 g. Every coach in the gym can use it.')}</div>
      <div style={{ display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))' }}>
        <Input label={t('Name (Arabic)')} value={form.nameAr} onChange={(e) => setForm((f) => ({ ...f, nameAr: e.target.value }))} error={err('name')} dir="rtl" />
        <Input label={t('Name (English)')} value={form.nameEn} onChange={(e) => setForm((f) => ({ ...f, nameEn: e.target.value }))} />
      </div>
      <div style={{ display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fit, minmax(110px, 1fr))' }}>
        {nutrient('kcal', t('kcal'))}
        {nutrient('protein', t('Protein (g)'))}
        {nutrient('carbs', t('Carbs (g)'))}
        {nutrient('fat', t('Fat (g)'))}
        {nutrient('fiber', t('Fiber (g)'))}
      </div>
      {similar && (
        <Alert type="warning">
          <div style={{ display: 'grid', gap: 6 }}>
            <div>{t('A similar food already exists. Use it, or add yours anyway.')}</div>
            {similar.map((f) => (
              <button key={f.id} type="button" onClick={() => onCreated(f)} style={{ textAlign: 'start', background: 'none', border: 'none', color: 'var(--navy)', cursor: 'pointer', padding: 0, fontFamily: 'inherit', fontWeight: 600 }}>
                {foodName(f.name, lang)}
              </button>
            ))}
          </div>
        </Alert>
      )}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'space-between' }}>
        <Btn variant="ghost" onClick={onBack}><ArrowLeft size={13} /> {t('Back to search')}</Btn>
        <span style={{ display: 'inline-flex', gap: 8 }}>
          {similar && <Btn variant="outline" onClick={() => save(true)} disabled={saving}>{t('Add anyway')}</Btn>}
          <Btn onClick={() => save(false)} disabled={saving}>{saving ? <Spinner size="sm" /> : <Plus size={13} />} {t('Add food')}</Btn>
        </span>
      </div>
    </div>
  );
}

/**
 * Search the food database, pick a serving and quantity, and return a plan item.
 * `onPick(item)` gets a local item (lib/nutritionPlan itemFromFood); the server recomputes it on save.
 */
export default function FoodPicker({ title, onClose, onPick }) {
  const { t, lang } = useI18n();
  const [query, setQuery] = useState('');
  const debounced = useDebounced(query.trim(), 300);
  const [results, setResults] = useState([]);
  const [hint, setHint] = useState(null);
  const [searching, setSearching] = useState(false);
  const [picked, setPicked] = useState(null);
  const [unit, setUnit] = useState('g');
  const [quantity, setQuantity] = useState('100');
  const [adding, setAdding] = useState(false);
  const reqRef = useRef(0);

  useEffect(() => {
    if (!debounced) { setResults([]); setHint(null); return; }
    const id = ++reqRef.current;
    setSearching(true);
    searchFoods({ q: debounced, limit: 25 })
      .then((res) => {
        if (id !== reqRef.current) return;
        setResults(res.data.foods || []);
        setHint(res.data);
      })
      .catch(() => { if (id === reqRef.current) toast.error(t('Search failed')); })
      .finally(() => { if (id === reqRef.current) setSearching(false); });
  }, [debounced, t]);

  const choose = (food) => {
    setPicked(food);
    setAdding(false);
    const first = food.servings?.[0];
    if (first) {
      setUnit(first.label?.en || first.label?.ar);
      setQuantity('1');
    } else {
      setUnit('g');
      setQuantity('100');
    }
  };

  const preview = picked ? itemFromFood(picked, { quantity: Number(quantity) || 0, unitLabel: unit }) : null;
  const canAdd = picked && Number(quantity) > 0;

  return (
    <Modal
      open
      onClose={onClose}
      title={title || t('Add food')}
      size="lg"
      footer={picked ? (
        <>
          <Btn variant="outline" onClick={() => setPicked(null)}>{t('Back to search')}</Btn>
          <Btn onClick={() => onPick(itemFromFood(picked, { quantity: Number(quantity), unitLabel: unit }))} disabled={!canAdd}>
            <Plus size={13} /> {t('Add')}
          </Btn>
        </>
      ) : null}
    >
      {adding ? (
        <QuickAddFood initialName={query.trim()} onCreated={choose} onBack={() => setAdding(false)} />
      ) : picked ? (
        <div style={{ display: 'grid', gap: 12 }}>
          <div>
            <div style={{ fontWeight: 700 }}>{foodName(picked.name, lang)}</div>
            <div style={{ fontSize: 12, color: 'var(--t3)' }}>
              {t('Per 100 g')}: {round1(picked.per100g.kcal)} {t('kcal')} · {t('P')} {round1(picked.per100g.protein)} · {t('C')} {round1(picked.per100g.carbs)} · {t('F')} {round1(picked.per100g.fat)}
            </div>
          </div>
          <div style={{ display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))' }}>
            <Input label={t('Quantity')} type="number" min="0" step="0.1" inputMode="decimal" value={quantity} onChange={(e) => setQuantity(e.target.value)} autoFocus />
            <Select label={t('Unit')} value={unit} onChange={(e) => setUnit(e.target.value)}>
              <option value="g">{t('grams')}</option>
              {(picked.servings || []).map((s) => {
                const value = s.label?.en || s.label?.ar;
                return <option key={value} value={value}>{`${servingLabel(s, lang)} (${s.grams} ${t('g')})`}</option>;
              })}
            </Select>
          </div>
          {preview && (
            <div style={{ fontSize: 13 }}>
              <strong>{preview.grams} {t('g')}</strong> · <MacroLine n={preview} />
            </div>
          )}
        </div>
      ) : (
        <div style={{ display: 'grid', gap: 10 }}>
          <div style={{ position: 'relative' }}>
            <Input placeholder={t('Search foods in Arabic or English…')} value={query} onChange={(e) => setQuery(e.target.value)} autoFocus />
            <span style={{ position: 'absolute', insetInlineEnd: 12, top: 11, color: 'var(--t3)' }}>{searching ? <Spinner size="sm" /> : <Search size={14} />}</span>
          </div>
          {!searching && <FoodSearchHint result={hint} query={debounced} onSearch={setQuery} />}
          <div style={{ display: 'grid', gap: 4, maxHeight: 360, overflowY: 'auto' }}>
            {results.map((f) => (
              <button
                key={`${f.kind}-${f.id}`}
                type="button"
                onClick={() => choose(f)}
                style={{ textAlign: 'start', padding: '8px 10px', border: '1px solid var(--border)', borderRadius: 8, background: 'var(--card, #fff)', cursor: 'pointer', fontFamily: 'inherit', color: 'var(--t1)' }}
              >
                <div style={{ fontWeight: 600, fontSize: 13 }}>{foodName(f.name, lang)}{f.brand ? <span style={{ color: 'var(--t3)', fontWeight: 400 }}> · {f.brand}</span> : null}</div>
                <div style={{ fontSize: 12, color: 'var(--t3)' }}>
                  {t('Per 100 g')}: {round1(f.per100g.kcal)} {t('kcal')} · {t('P')} {round1(f.per100g.protein)} · {t('C')} {round1(f.per100g.carbs)} · {t('F')} {round1(f.per100g.fat)}
                  {f.kind === 'custom' ? ` · ${t('Gym food')}` : ''}
                </div>
              </button>
            ))}
            {debounced && !searching && !results.length && (
              <div style={{ fontSize: 13, color: 'var(--t3)', padding: 8 }}>{t('No foods found.')}</div>
            )}
          </div>
          <div>
            <Btn variant={debounced && !searching && (!results.length || hint?.loose) ? 'outline' : 'ghost'} size="sm" onClick={() => setAdding(true)}>
              <Plus size={13} /> {debounced ? t('Can\'t find “{name}”? Add it as a gym food', { name: debounced }) : t('Can\'t find it? Add a custom food')}
            </Btn>
          </div>
        </div>
      )}
    </Modal>
  );
}
