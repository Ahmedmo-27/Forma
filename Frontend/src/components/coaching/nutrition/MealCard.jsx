import { useState } from 'react';
import { ChevronUp, ChevronDown, Trash2, Plus, Repeat, X, GripVertical } from 'lucide-react';
import useDragReorder from '../../../hooks/useDragReorder';
import { Btn, Input } from '../../ui';
import { useI18n } from '../../../i18n/useI18n';
import { LIMITS, foodName, mealTotals, unitOptions, withAmount, move } from '../../../lib/nutritionPlan';
import FoodPicker from './FoodPicker';

const iconBtn = {
  background: 'none', border: '1px solid var(--border)', borderRadius: 6, padding: 4, cursor: 'pointer',
  color: 'var(--t2)', display: 'inline-flex', alignItems: 'center',
};

function Macros({ n }) {
  const { t } = useI18n();
  return (
    <span style={{ fontSize: 12, color: 'var(--t3)', whiteSpace: 'nowrap' }}>
      {n.kcal} {t('kcal')} · {t('P')} {n.proteinG} · {t('C')} {n.carbsG} · {t('F')} {n.fatG}
    </span>
  );
}

/** One food line: name, quantity and unit, nutrients. Alternatives use the same row, indented. */
function ItemRow({ item, onChange, onRemove, readOnly, alternative, extra }) {
  const { t, lang } = useI18n();
  const units = unitOptions(item, lang);
  return (
    <div
      style={{
        display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, padding: '6px 8px', borderRadius: 8,
        background: alternative ? 'color-mix(in srgb, var(--navy) 4%, transparent)' : 'transparent',
        marginInlineStart: alternative ? 22 : 0,
      }}
    >
      <div style={{ flex: '1 1 180px', minWidth: 0 }}>
        <div style={{ fontSize: 13, fontWeight: alternative ? 500 : 600, overflow: 'hidden', textOverflow: 'ellipsis' }}>
          {alternative && <span style={{ color: 'var(--t3)' }}>{t('or')} </span>}
          {foodName(item.nameSnapshot, lang)}
        </div>
        <Macros n={item} />
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <input
          type="number"
          min="0"
          step="0.1"
          inputMode="decimal"
          aria-label={t('Quantity')}
          value={item.quantity}
          disabled={readOnly}
          onChange={(e) => onChange(withAmount(item, { quantity: e.target.value }))}
          style={{ width: 72, padding: '5px 6px', border: '1px solid var(--border-md)', borderRadius: 6, fontFamily: 'inherit', fontSize: 13, background: 'var(--card, #fff)', color: 'var(--t1)' }}
        />
        <select
          aria-label={t('Unit')}
          value={item.unitLabel}
          disabled={readOnly}
          onChange={(e) => onChange(withAmount(item, { unitLabel: e.target.value }))}
          style={{ padding: '5px 6px', border: '1px solid var(--border-md)', borderRadius: 6, fontFamily: 'inherit', fontSize: 13, maxWidth: 140, background: 'var(--card, #fff)', color: 'var(--t1)' }}
        >
          {units.map((u) => <option key={u.value} value={u.value}>{u.value === 'g' ? t('g') : u.label}</option>)}
        </select>
        {item.unitLabel !== 'g' && <span style={{ fontSize: 11, color: 'var(--t3)' }}>{item.grams} {t('g')}</span>}
        {extra}
        {!readOnly && (
          <button type="button" style={iconBtn} onClick={onRemove} title={t('Remove')} aria-label={t('Remove')}>
            <X size={13} />
          </button>
        )}
      </div>
    </div>
  );
}

/**
 * A meal: name, time, notes, its foods with alternatives and the meal subtotal.
 * `onChange(meal)` gets the whole updated meal.
 */
export default function MealCard({ meal, index, count, onChange, onRemove, onMove, readOnly, gripProps }) {
  const { t } = useI18n();
  const [picker, setPicker] = useState(null); // { itemIndex } for an alternative, {} for a new item
  const totals = mealTotals(meal);
  const items = meal.items || [];
  const set = (patch) => onChange({ ...meal, ...patch });
  const setItem = (i, next) => set({ items: items.map((it, j) => (j === i ? next : it)) });
  const dragItem = useDragReorder((from, to) => set({ items: move(items, from, to) }), { disabled: readOnly });

  const onPick = (picked) => {
    if (picker.itemIndex != null) {
      const it = items[picker.itemIndex];
      setItem(picker.itemIndex, { ...it, alternatives: [...(it.alternatives || []), { ...picked, alternatives: undefined }] });
    } else {
      set({ items: [...items, picked] });
    }
    setPicker(null);
  };

  return (
    <div style={{ border: '1px solid var(--border)', borderRadius: 10, padding: 12, display: 'grid', gap: 8, background: 'var(--card, #fff)' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'flex-end' }}>
        {!readOnly && gripProps && (
          <button {...gripProps} aria-label={t('Drag to reorder')} title={t('Drag to reorder')} style={{ ...iconBtn, ...gripProps.style, border: 0, alignSelf: 'center' }}>
            <GripVertical size={16} />
          </button>
        )}
        <div style={{ flex: '2 1 160px' }}>
          <Input label={t('Meal')} value={meal.name} maxLength={60} onChange={(e) => set({ name: e.target.value })} disabled={readOnly} />
        </div>
        <div style={{ flex: '1 1 110px' }}>
          <Input label={t('Time')} type="time" value={meal.time || ''} onChange={(e) => set({ time: e.target.value || null })} disabled={readOnly} />
        </div>
        {!readOnly && (
          <div style={{ display: 'flex', gap: 4, paddingBottom: 14 }}>
            <button type="button" style={iconBtn} onClick={() => onMove(-1)} disabled={index === 0} title={t('Move up')} aria-label={t('Move up')}><ChevronUp size={14} /></button>
            <button type="button" style={iconBtn} onClick={() => onMove(1)} disabled={index === count - 1} title={t('Move down')} aria-label={t('Move down')}><ChevronDown size={14} /></button>
            <button type="button" style={{ ...iconBtn, color: 'var(--red)' }} onClick={onRemove} title={t('Remove meal')} aria-label={t('Remove meal')}><Trash2 size={14} /></button>
          </div>
        )}
      </div>

      <div style={{ display: 'grid', gap: 2 }}>
        {items.map((it, i) => (
          <div key={it._id || `${it.foodId}-${i}`} {...dragItem.row(i)} style={{ ...dragItem.row(i).style, borderBottom: '1px dashed var(--border)', paddingBottom: 4, borderRadius: 0 }}>
            <ItemRow
              item={it}
              readOnly={readOnly}
              onChange={(next) => setItem(i, next)}
              onRemove={() => set({ items: items.filter((_, j) => j !== i) })}
              extra={!readOnly && (
                <>
                  <button {...dragItem.grip(i)} style={{ ...iconBtn, ...dragItem.grip(i).style }} title={t('Drag to reorder')} aria-label={t('Drag to reorder')}><GripVertical size={13} /></button>
                  <button type="button" style={iconBtn} onClick={() => set({ items: move(items, i, i - 1) })} disabled={i === 0} title={t('Move up')} aria-label={t('Move up')}><ChevronUp size={13} /></button>
                  <button type="button" style={iconBtn} onClick={() => set({ items: move(items, i, i + 1) })} disabled={i === items.length - 1} title={t('Move down')} aria-label={t('Move down')}><ChevronDown size={13} /></button>
                  {(it.alternatives || []).length < LIMITS.alternativesPerItem && (
                    <button type="button" style={iconBtn} onClick={() => setPicker({ itemIndex: i })} title={t('Add alternative')} aria-label={t('Add alternative')}><Repeat size={13} /></button>
                  )}
                </>
              )}
            />
            {(it.alternatives || []).map((alt, a) => (
              <ItemRow
                key={alt._id || `${alt.foodId}-${a}`}
                item={alt}
                alternative
                readOnly={readOnly}
                onChange={(next) => setItem(i, { ...it, alternatives: it.alternatives.map((x, k) => (k === a ? next : x)) })}
                onRemove={() => setItem(i, { ...it, alternatives: it.alternatives.filter((_, k) => k !== a) })}
              />
            ))}
          </div>
        ))}
        {!items.length && <div style={{ fontSize: 13, color: 'var(--t3)', padding: '4px 0' }}>{t('No foods in this meal yet.')}</div>}
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', justifyContent: 'space-between' }}>
        {!readOnly && items.length < LIMITS.itemsPerMeal ? (
          <Btn size="sm" variant="outline" onClick={() => setPicker({})}><Plus size={13} /> {t('Add food')}</Btn>
        ) : <span />}
        <span style={{ fontSize: 12, fontWeight: 600 }}>{t('Meal total')}: <Macros n={totals} /></span>
      </div>

      {(meal.notes || !readOnly) && (
        <Input label={t('Notes')} value={meal.notes || ''} maxLength={500} onChange={(e) => set({ notes: e.target.value })} disabled={readOnly} />
      )}

      {picker && (
        <FoodPicker
          title={picker.itemIndex != null ? t('Add alternative') : t('Add food')}
          onClose={() => setPicker(null)}
          onPick={onPick}
        />
      )}
    </div>
  );
}
