import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import toast from 'react-hot-toast';
import { Apple, Plus, Pencil, Archive, RotateCcw, AlertTriangle, CheckCircle2, ExternalLink, Trash2 } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import usePageTitle from '../../hooks/usePageTitle';
import Layout from '../../components/Layout';
import {
  PageHeader, Card, Spinner, EmptyState, Btn, Input, Select, Modal, Tabs, FilterTabs, SearchInput, Switch, Alert, Pagination,
} from '../../components/ui';
import FoodSearchHint from '../../components/coaching/nutrition/FoodSearchHint';
import {
  searchFoods, getFood, getCustomFoods, createCustomFood, updateCustomFood, archiveCustomFood,
} from '../../api/endpoints';
import { useI18n } from '../../i18n/useI18n';
import { foodNames, round1, macroCheck, emptyForm, formFromFood, payloadFromForm, formErrors } from '../../lib/foodForm';
import { useFormat } from '../../i18n/useFormat';

const MANAGER_ROLES = new Set(['Head Coach', 'Owner', 'General Manager']);
const CATEGORY_KEYS = [
  'grains', 'bread', 'cereal', 'legumes', 'nuts', 'vegetables', 'fruits', 'dairy', 'eggs', 'poultry', 'meat', 'fish',
  'fats', 'sweets', 'beverages', 'supplements', 'condiments', 'snacks', 'fastfood', 'egyptian', 'egyptian_dessert',
  'egyptian_drink', 'packaged', 'other',
];
const SEARCH_DELAY_MS = 250;

function categoryLabels(t) {
  return {
    grains: t('Grains & rice'), bread: t('Bread'), cereal: t('Cereal & oats'), legumes: t('Legumes'),
    nuts: t('Nuts & seeds'), vegetables: t('Vegetables'), fruits: t('Fruits'), dairy: t('Dairy & cheese'),
    eggs: t('Eggs'), poultry: t('Poultry'), meat: t('Meat'), fish: t('Fish & seafood'), fats: t('Oils & fats'),
    sweets: t('Sweets'), beverages: t('Drinks'), supplements: t('Supplements'), condiments: t('Sauces & spices'),
    snacks: t('Snacks'), fastfood: t('Fast food'), egyptian: t('Egyptian dishes'),
    egyptian_dessert: t('Egyptian desserts'), egyptian_drink: t('Egyptian drinks'), packaged: t('Packaged foods'),
    other: t('Other'),
  };
}

function sourceLabels(t) {
  return { usda: t('USDA'), recipe: t('Recipe'), off: t('Open Food Facts'), edamam: t('Edamam'), custom: t('Gym food') };
}

const SOURCE_COLORS = { usda: 'var(--blue)', recipe: 'var(--green)', off: 'var(--amber)', custom: 'var(--navy)' };

function useDebounced(value, delay) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(id);
  }, [value, delay]);
  return debounced;
}

// ── Shared bits ──────────────────────────────────────────────────────────────

function SourceTag({ source }) {
  const { t } = useI18n();
  const color = SOURCE_COLORS[source] || 'var(--t3)';
  return (
    <span style={{
      fontSize: 10, fontWeight: 700, padding: '2px 7px', borderRadius: 10, whiteSpace: 'nowrap',
      color, border: `1px solid color-mix(in srgb, ${color} 40%, transparent)`,
      background: `color-mix(in srgb, ${color} 8%, transparent)`,
    }}>{sourceLabels(t)[source] || source}</span>
  );
}

function MacroLine({ per100g }) {
  const { t } = useI18n();
  const cell = (label, value, unit) => (
    <span style={{ whiteSpace: 'nowrap' }}>
      <span style={{ color: 'var(--t4)' }}>{label} </span>
      <span style={{ fontWeight: 700, color: 'var(--t1)' }}>{round1(value) ?? '—'}</span>
      <span style={{ color: 'var(--t4)' }}>{unit}</span>
    </span>
  );
  return (
    <div style={{ display: 'flex', gap: 12, fontSize: 12, flexWrap: 'wrap' }}>
      {cell(t('kcal'), per100g.kcal, '')}
      {cell(t('P'), per100g.protein, t('g'))}
      {cell(t('C'), per100g.carbs, t('g'))}
      {cell(t('F'), per100g.fat, t('g'))}
    </div>
  );
}

function FoodRow({ food, onOpen, actions }) {
  const { t, lang } = useI18n();
  const { title, subtitle } = foodNames(food, lang);
  return (
    <div
      onClick={() => onOpen(food)}
      style={{
        display: 'flex', alignItems: 'center', gap: 12, padding: '12px 18px',
        borderBottom: '1px solid var(--border)', cursor: 'pointer', opacity: food.archived ? 0.55 : 1,
      }}
      onMouseEnter={(e) => { e.currentTarget.style.background = 'var(--bg)'; }}
      onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; }}
    >
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--t1)' }}>{title}</span>
          <SourceTag source={food.source} />
          {food.archived && <span style={{ fontSize: 11, color: 'var(--t4)' }}>{t('Archived')}</span>}
        </div>
        <div style={{ fontSize: 11, color: 'var(--t4)', marginTop: 2 }}>
          {[subtitle, food.brand].filter(Boolean).join(' · ') || categoryLabels(t)[food.category]}
        </div>
      </div>
      <div style={{ flexShrink: 0, textAlign: 'end' }}>
        <MacroLine per100g={food.per100g} />
        <div style={{ fontSize: 10, color: 'var(--t4)', marginTop: 2 }}>{t('per 100 g')}</div>
      </div>
      {actions && <div onClick={(e) => e.stopPropagation()} style={{ display: 'flex', gap: 6 }}>{actions}</div>}
    </div>
  );
}

// ── Detail ───────────────────────────────────────────────────────────────────

function FoodDetailModal({ food: summary, onClose, onEdit, canEdit }) {
  // canEdit is a function: search results don't carry the creator, so it's decided on the loaded food.
  const { t, lang } = useI18n();
  const [food, setFood] = useState(null);
  const [grams, setGrams] = useState('100');

  useEffect(() => {
    let alive = true;
    getFood(summary.kind, summary.id)
      .then((res) => { if (alive) setFood(res.data.food); })
      .catch(() => { toast.error(t('Failed to load food')); onClose(); });
    return () => { alive = false; };
  }, [summary, onClose, t]);

  const { title, subtitle } = foodNames(summary, lang);
  const g = Number(grams) > 0 ? Number(grams) : 0;
  const scale = (v) => (v == null ? '—' : round1((v * g) / 100));
  const rows = food ? [
    [t('Calories'), food.per100g.kcal, t('kcal')],
    [t('Protein'), food.per100g.protein, t('g')],
    [t('Carbs'), food.per100g.carbs, t('g')],
    [t('Fat'), food.per100g.fat, t('g')],
    [t('Fiber'), food.per100g.fiber, t('g')],
    [t('Sugar'), food.per100g.sugar, t('g')],
    [t('Saturated fat'), food.per100g.satFat, t('g')],
    [t('Sodium'), food.per100g.sodiumMg, t('mg')],
  ] : [];

  return (
    <Modal
      open
      onClose={onClose}
      title={title}
      size="lg"
      footer={food && canEdit(food) ? <Btn variant="outline" onClick={() => onEdit(food)}><Pencil size={14} /> {t('Edit')}</Btn> : null}
    >
      {!food ? (
        <div style={{ display: 'flex', justifyContent: 'center', padding: 40 }}><Spinner /></div>
      ) : (
        <div style={{ display: 'grid', gap: 16 }}>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', fontSize: 12, color: 'var(--t3)' }}>
            {subtitle && <span>{subtitle}</span>}
            <SourceTag source={food.source} />
            <span>{categoryLabels(t)[food.category]}</span>
            {food.brand && <span>· {food.brand}</span>}
          </div>

          {food.macroCheck && !food.macroCheck.ok && (
            <Alert type="warning">
              {t('Calories don\'t match the macros: protein, carbs and fat add up to about {kcal} kcal.', { kcal: Math.round(food.macroCheck.estimatedKcal) })}
            </Alert>
          )}
          {food.source !== 'custom' && food.reviewStatus === 'needs_review' && food.source !== 'usda' && (
            <div style={{ fontSize: 12, color: 'var(--t4)' }}>{t('Values not yet reviewed by a nutritionist.')}</div>
          )}

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }}>
            <Input label={t('Amount (g)')} type="number" min="0" value={grams} onChange={(e) => setGrams(e.target.value)} fieldStyle={{ width: 130, marginBottom: 0 }} />
            <Btn size="sm" variant={grams === '100' ? 'primary' : 'outline'} onClick={() => setGrams('100')}>{t('100 g')}</Btn>
            {food.servings.map((s, i) => (
              <Btn key={i} size="sm" variant={Number(grams) === s.grams ? 'primary' : 'outline'} onClick={() => setGrams(String(s.grams))}>
                {(lang === 'ar' ? s.label.ar || s.label.en : s.label.en || s.label.ar)} ({s.grams} {t('g')})
              </Btn>
            ))}
          </div>

          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
            <thead>
              <tr style={{ color: 'var(--t4)', fontSize: 11, textAlign: 'start' }}>
                <th style={{ textAlign: 'start', padding: '6px 0' }}>{t('Nutrient')}</th>
                <th style={{ textAlign: 'end' }}>{t('Per 100 g')}</th>
                <th style={{ textAlign: 'end' }}>{t('For {grams} g', { grams: g })}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(([label, v, unit]) => (
                <tr key={label} style={{ borderTop: '1px solid var(--border)' }}>
                  <td style={{ padding: '7px 0', color: 'var(--t2)' }}>{label}</td>
                  <td style={{ textAlign: 'end', color: 'var(--t3)' }}>{v == null ? '—' : `${round1(v)} ${unit}`}</td>
                  <td style={{ textAlign: 'end', fontWeight: 700, color: 'var(--t1)' }}>{v == null ? '—' : `${scale(v)} ${unit}`}</td>
                </tr>
              ))}
            </tbody>
          </table>

          {food.recipe?.ingredients?.length > 0 && (
            <div>
              <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--t2)', marginBottom: 6 }}>
                {t('Recipe used for these values')}
              </div>
              <div style={{ fontSize: 12, color: 'var(--t3)', display: 'grid', gap: 3 }}>
                {food.recipe.ingredients.map((ing, i) => (
                  <div key={i} style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                    <span dir="ltr">{ing.usda || ing.key}</span>
                    <span style={{ whiteSpace: 'nowrap' }}>{ing.grams} {t('g')}</span>
                  </div>
                ))}
              </div>
              {food.recipe.finalMass && food.recipe.rawMass && food.recipe.finalMass !== food.recipe.rawMass && (
                <div style={{ fontSize: 11, color: 'var(--t4)', marginTop: 6 }}>
                  {t('Cooked weight {final} g from {raw} g of ingredients.', { final: Math.round(food.recipe.finalMass), raw: Math.round(food.recipe.rawMass) })}
                </div>
              )}
            </div>
          )}

          {food.source === 'custom' && (
            <div style={{ fontSize: 12, color: 'var(--t4)' }}>
              {t('Added by {name} for this gym. Not verified.', { name: food.createdByName || t('a coach') })}
              {food.sourceNote ? ` ${t('Source: {note}', { note: food.sourceNote })}` : ''}
            </div>
          )}
          {food.attribution && (
            <div style={{ fontSize: 11, color: 'var(--t4)', display: 'flex', gap: 6, alignItems: 'center' }}>
              <span>{t('Food data from Open Food Facts (ODbL)')}</span>
              {food.sourceUrl && (
                <a href={food.sourceUrl} target="_blank" rel="noreferrer noopener" style={{ color: 'var(--blue)', display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                  {t('View product')} <ExternalLink size={11} />
                </a>
              )}
            </div>
          )}
          {food.source === 'usda' && (
            <div style={{ fontSize: 11, color: 'var(--t4)' }}>{t('Source: USDA FoodData Central')}</div>
          )}
        </div>
      )}
    </Modal>
  );
}

// ── Add / edit form ──────────────────────────────────────────────────────────

function FoodFormModal({ food, initialName = '', onClose, onSaved }) {
  const { t, lang } = useI18n();
  const [form, setForm] = useState(() => {
    if (food) return formFromFood(food);
    // A name the search didn't find goes in the field for its script.
    const blank = emptyForm();
    return /[\u0600-\u06FF]/.test(initialName) ? { ...blank, nameAr: initialName } : { ...blank, nameEn: initialName };
  });
  const [touched, setTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [similar, setSimilar] = useState(null);
  const labels = categoryLabels(t);

  const errors = formErrors(form, t);
  const check = macroCheck(form.per100g);
  const set = (key, value) => setForm((f) => ({ ...f, [key]: value }));
  const setNutrient = (key, value) => setForm((f) => ({ ...f, per100g: { ...f.per100g, [key]: value } }));
  const setServing = (i, key, value) => setForm((f) => ({
    ...f, servings: f.servings.map((s, j) => (j === i ? { ...s, [key]: value } : s)),
  }));

  const save = async (force = false) => {
    setTouched(true);
    if (Object.keys(errors).length) return;
    setSaving(true);
    try {
      const payload = payloadFromForm(form);
      const res = food ? await updateCustomFood(food.id, payload) : await createCustomFood(payload, { force });
      toast.success(food ? t('Food updated') : t('Food added'));
      onSaved(res.data.food);
    } catch (err) {
      const data = err?.response?.data;
      if (err?.response?.status === 409 && data?.code === 'FOOD_EXISTS') setSimilar(data.similar || []);
      else toast.error(data?.message || t('Failed to save food'));
    } finally {
      setSaving(false);
    }
  };

  const err = (k) => (touched ? errors[k] : undefined);
  const nutrientInput = (key, label, unit) => (
    <Input
      key={key}
      label={`${label} (${unit})`}
      type="number"
      min="0"
      step="0.1"
      inputMode="decimal"
      value={form.per100g[key]}
      onChange={(e) => setNutrient(key, e.target.value)}
      error={err(key)}
    />
  );

  return (
    <Modal
      open
      onClose={onClose}
      title={food ? t('Edit food') : t('Add a food')}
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
              <span>{t('A food with this name already exists. Use it instead of adding a copy?')}</span>
              {similar.map((s) => (
                <span key={s.id} style={{ fontWeight: 600 }}>
                  {foodNames(s, lang).title} · {round1(s.per100g.kcal)} {t('kcal')} · {sourceLabels(t)[s.source]}
                </span>
              ))}
              <div><Btn size="sm" variant="outline" onClick={() => save(true)} disabled={saving}>{t('Add it anyway')}</Btn></div>
            </div>
          </Alert>
        )}

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12 }}>
          <Input label={t('Name (Arabic)')} dir="rtl" value={form.nameAr} onChange={(e) => set('nameAr', e.target.value)} error={err('name')} maxLength={200} />
          <Input label={t('Name (English)')} dir="ltr" value={form.nameEn} onChange={(e) => set('nameEn', e.target.value)} maxLength={200} />
          <Input label={t('Brand (optional)')} value={form.brand} onChange={(e) => set('brand', e.target.value)} maxLength={120} />
          <Select label={t('Category')} value={form.category} onChange={(e) => set('category', e.target.value)}>
            {CATEGORY_KEYS.map((k) => <option key={k} value={k}>{labels[k]}</option>)}
          </Select>
        </div>

        <div>
          <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--t2)', marginBottom: 8 }}>{t('Nutrition per 100 g')}</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 12 }}>
            {nutrientInput('kcal', t('Calories'), t('kcal'))}
            {nutrientInput('protein', t('Protein'), t('g'))}
            {nutrientInput('carbs', t('Carbs'), t('g'))}
            {nutrientInput('fat', t('Fat'), t('g'))}
          </div>
          {check && (
            <div style={{
              display: 'flex', gap: 6, alignItems: 'center', fontSize: 12, marginTop: 4,
              color: check.ok ? 'var(--green)' : 'var(--amber)',
            }}>
              {check.ok ? <CheckCircle2 size={14} /> : <AlertTriangle size={14} />}
              {check.ok
                ? t('Calories match the macros (about {kcal} kcal).', { kcal: check.estimated })
                : t('Protein, carbs and fat add up to about {kcal} kcal. Check the label: you can still save.', { kcal: check.estimated })}
            </div>
          )}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 12, marginTop: 12 }}>
            {nutrientInput('fiber', t('Fiber'), t('g'))}
            {nutrientInput('sugar', t('Sugar'), t('g'))}
            {nutrientInput('satFat', t('Saturated fat'), t('g'))}
            {nutrientInput('sodiumMg', t('Sodium'), t('mg'))}
          </div>
          <div style={{ fontSize: 11, color: 'var(--t4)' }}>{t('Fiber, sugar, saturated fat and sodium are optional.')}</div>
        </div>

        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
            <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--t2)' }}>{t('Serving sizes (optional)')}</span>
            {form.servings.length < 12 && (
              <Btn size="sm" variant="outline" onClick={() => set('servings', [...form.servings, { labelEn: '', labelAr: '', grams: '' }])}>
                <Plus size={13} /> {t('Add serving')}
              </Btn>
            )}
          </div>
          {form.servings.length === 0 && (
            <div style={{ fontSize: 11, color: 'var(--t4)' }}>{t('For example: 1 piece = 30 g, 1 cup = 240 g.')}</div>
          )}
          {form.servings.map((s, i) => (
            <div key={i} style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 100px auto', gap: 8, alignItems: 'end' }}>
              <Input label={i === 0 ? t('Label (Arabic)') : undefined} dir="rtl" value={s.labelAr} onChange={(e) => setServing(i, 'labelAr', e.target.value)} maxLength={80} />
              <Input label={i === 0 ? t('Label (English)') : undefined} dir="ltr" value={s.labelEn} onChange={(e) => setServing(i, 'labelEn', e.target.value)} maxLength={80} />
              <Input label={i === 0 ? t('Grams') : undefined} type="number" min="0" value={s.grams} onChange={(e) => setServing(i, 'grams', e.target.value)} />
              <button
                type="button"
                aria-label={t('Remove serving')}
                onClick={() => set('servings', form.servings.filter((_, j) => j !== i))}
                style={{ background: 'none', border: 'none', color: 'var(--t4)', cursor: 'pointer', padding: 8, marginBottom: 14 }}
              ><Trash2 size={15} /></button>
            </div>
          ))}
        </div>

        <Input
          label={t('Where the values came from (optional)')}
          placeholder={t('e.g. package label, restaurant menu')}
          value={form.sourceNote}
          onChange={(e) => set('sourceNote', e.target.value)}
          maxLength={200}
        />
      </div>
    </Modal>
  );
}

// ── Page ─────────────────────────────────────────────────────────────────────

export default function CoachFoods() {
  const { t } = useI18n();
  const { fmtNumber } = useFormat();
  usePageTitle(t('Food Database'));
  const { user } = useAuth();
  const isManager = MANAGER_ROLES.has(user?.role);
  const labels = categoryLabels(t);

  const [tab, setTab] = useState('search');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const [source, setSource] = useState('');
  const debouncedQuery = useDebounced(query.trim(), SEARCH_DELAY_MS);
  const [results, setResults] = useState({ foods: [], total: 0 });
  const [pageSize, setPageSize] = useState(25);
  // The page belongs to one search: a new query, filter or page size starts again at page 1 without an extra request.
  const searchKey = `${debouncedQuery}|${category}|${source}|${pageSize}`;
  const [paging, setPaging] = useState({ key: searchKey, page: 1 });
  const page = paging.key === searchKey ? paging.page : 1;
  const goToPage = (p) => { setPaging({ key: searchKey, page: p }); window.scrollTo({ top: 0, behavior: 'smooth' }); };
  const [searching, setSearching] = useState(false);
  const requestRef = useRef(0);

  const [customFoods, setCustomFoods] = useState([]);
  const [loadingCustom, setLoadingCustom] = useState(false);
  const [mineOnly, setMineOnly] = useState(false);
  const [showArchived, setShowArchived] = useState(false);

  const [detail, setDetail] = useState(null);
  const [editing, setEditing] = useState(null); // null | 'new' | { newName } | food

  const canEdit = useCallback(
    (food) => food.kind === 'custom' && (isManager || food.createdBy === String(user?._id)),
    [isManager, user],
  );

  // Search: the latest request wins, so a slow earlier response can't overwrite a newer one.
  useEffect(() => {
    if (tab !== 'search') return;
    if (!debouncedQuery && !category) { setResults({ foods: [], total: 0 }); return; }
    const id = ++requestRef.current;
    setSearching(true);
    searchFoods({ q: debouncedQuery, category: category || undefined, source: source || undefined, limit: pageSize, page })
      .then((res) => { if (id === requestRef.current) setResults(res.data); })
      .catch(() => { if (id === requestRef.current) toast.error(t('Search failed')); })
      .finally(() => { if (id === requestRef.current) setSearching(false); });
  }, [tab, debouncedQuery, category, source, pageSize, page, t]);

  const loadCustom = useCallback(async () => {
    setLoadingCustom(true);
    try {
      const res = await getCustomFoods({ mine: mineOnly ? 'true' : undefined, includeArchived: showArchived ? 'true' : undefined });
      setCustomFoods(res.data.foods || []);
    } catch {
      toast.error(t('Failed to load the gym\'s foods'));
    } finally {
      setLoadingCustom(false);
    }
  }, [mineOnly, showArchived, t]);

  useEffect(() => { if (tab === 'custom') loadCustom(); }, [tab, loadCustom]);

  const toggleArchived = async (food) => {
    try {
      if (food.archived) await updateCustomFood(food.id, { archived: false });
      else await archiveCustomFood(food.id);
      toast.success(food.archived ? t('Food restored') : t('Food archived'));
      loadCustom();
    } catch (err) {
      toast.error(err?.response?.data?.message || t('Failed to save food'));
    }
  };

  const onSaved = (saved) => {
    setEditing(null);
    setDetail(null);
    if (tab === 'custom') loadCustom();
    else if (saved) {
      // A food just added from a search that found nothing shows up at the top of that search.
      setResults((r) => (r.foods.some((f) => f.id === saved.id)
        ? { ...r, foods: r.foods.map((f) => (f.id === saved.id ? { ...f, ...saved } : f)) }
        : { ...r, foods: [saved, ...r.foods], total: (r.total || 0) + 1 }));
    }
  };

  const sourceOptions = useMemo(() => [
    { value: '', label: t('All') },
    { value: 'usda', label: t('Basic foods') },
    { value: 'recipe', label: t('Egyptian dishes') },
    { value: 'off', label: t('Packaged products') },
    { value: 'custom', label: t('Gym foods') },
  ], [t]);

  return (
    <Layout>
      <PageHeader title={t('Food Database')}>
        <Btn onClick={() => setEditing('new')}><Plus size={15} /> {t('Add a food')}</Btn>
      </PageHeader>

      <div className="page-wrap" style={{ paddingTop: 12, paddingBottom: 32 }}>
        <Tabs
          tabs={[{ id: 'search', label: t('Search foods') }, { id: 'custom', label: t('Gym foods') }]}
          active={tab}
          onChange={setTab}
        />

        {tab === 'search' ? (
          <>
            <div style={{ display: 'grid', gap: 10, marginBottom: 14 }}>
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
                <SearchInput value={query} onChange={setQuery} placeholder={t('Search in Arabic or English, e.g. فراخ or oats')} width={360} />
                <Select clearable value={category} onChange={(e) => setCategory(e.target.value)} fieldStyle={{ width: 200, marginBottom: 0 }}>
                  <option value="">{t('All categories')}</option>
                  {CATEGORY_KEYS.map((k) => <option key={k} value={k}>{labels[k]}</option>)}
                </Select>
              </div>
              <FilterTabs options={sourceOptions} active={source} onChange={setSource} />
            </div>

            <Card noPad>
              {searching && results.foods.length === 0 ? (
                <div style={{ display: 'flex', justifyContent: 'center', padding: 50 }}><Spinner /></div>
              ) : !debouncedQuery && !category ? (
                <EmptyState icon={Apple} message={t('Search the food database')} sub={t('Basic foods, Egyptian dishes and packaged products sold in Egypt, with Arabic names.')} />
              ) : results.foods.length === 0 ? (
                <div style={{ textAlign: 'center' }}>
                  <EmptyState icon={Apple} message={t('No foods found')} sub={t('Try a shorter word, or add the food yourself.')} />
                  {debouncedQuery && (
                    <div style={{ paddingBottom: 24 }}>
                      <Btn onClick={() => setEditing({ newName: debouncedQuery })}><Plus size={14} /> {t('Add “{name}” as a gym food', { name: debouncedQuery })}</Btn>
                    </div>
                  )}
                </div>
              ) : (
                <>
                  {!searching && (
                    <div style={{ padding: '10px 18px 0' }}>
                      <FoodSearchHint result={results} query={debouncedQuery} onSearch={setQuery} />
                    </div>
                  )}
                  <div style={{ padding: '10px 18px', fontSize: 12, color: 'var(--t4)', borderBottom: '1px solid var(--border)', display: 'flex', justifyContent: 'space-between' }}>
                    <span>
                      {t('{count} matches', { count: fmtNumber(results.total) })}
                    </span>
                    {searching && <Spinner size="sm" />}
                  </div>
                  {results.foods.map((f) => <FoodRow key={`${f.kind}:${f.id}`} food={f} onOpen={setDetail} />)}
                  <Pagination
                    page={page}
                    totalPages={Math.ceil(results.total / pageSize)}
                    total={results.total}
                    pageSize={pageSize}
                    pageSizeOptions={[25, 50]}
                    onPageChange={goToPage}
                    onPageSizeChange={setPageSize}
                  />
                </>
              )}
            </Card>
            {results.foods.some((f) => f.source === 'off') && (
              <div style={{ fontSize: 11, color: 'var(--t4)', marginTop: 8 }}>{t('Food data from Open Food Facts (ODbL)')}</div>
            )}
          </>
        ) : (
          <>
            <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap', marginBottom: 14 }}>
              <Switch label={t('Only foods I added')} checked={mineOnly} onChange={setMineOnly} />
              <Switch label={t('Show archived')} checked={showArchived} onChange={setShowArchived} />
            </div>
            <Card noPad>
              {loadingCustom ? (
                <div style={{ display: 'flex', justifyContent: 'center', padding: 50 }}><Spinner /></div>
              ) : customFoods.length === 0 ? (
                <EmptyState icon={Apple} message={t('No gym foods yet')} sub={t('Foods your coaches add appear here and in search. Values entered by coaches are not verified.')} />
              ) : (
                customFoods.map((f) => (
                  <FoodRow
                    key={f.id}
                    food={f}
                    onOpen={setDetail}
                    actions={canEdit(f) ? (
                      <>
                        <Btn size="sm" variant="outline" onClick={() => setEditing(f)}><Pencil size={13} /></Btn>
                        <Btn size="sm" variant="outline" onClick={() => toggleArchived(f)}>
                          {f.archived ? <RotateCcw size={13} /> : <Archive size={13} />}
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
        <FoodDetailModal
          food={detail}
          onClose={() => setDetail(null)}
          canEdit={canEdit}
          onEdit={(food) => { setDetail(null); setEditing(food); }}
        />
      )}
      {editing && (
        <FoodFormModal
          food={editing === 'new' || editing.newName !== undefined ? null : editing}
          initialName={editing.newName || ''}
          onClose={() => setEditing(null)}
          onSaved={onSaved}
        />
      )}
    </Layout>
  );
}

