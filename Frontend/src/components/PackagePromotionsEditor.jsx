import { useEffect, useMemo, useState } from 'react';
import { Input, Select, Btn } from './ui';
import { getPackages, getRetailProducts } from '../api/endpoints';
import { useI18n } from '../i18n/useI18n';
import { tr } from '../i18n/translate';

export const PROMOTION_TYPES = [
  { value: 'package', label: tr('Gift package') },
  { value: 'product', label: tr('Retail product') },
  { value: 'freeze_days', label: tr('Freeze days') },
  { value: 'invitations', label: tr('Guest invitations') },
  { value: 'pt_sessions', label: tr('PT sessions') },
  { value: 'session_credits', label: tr('Session credits') },
];

const REF_TYPES = new Set(['package', 'product']);

export function emptyPromotionLine() {
  return { type: 'freeze_days', refId: '', quantity: '1', name: '' };
}

export function promotionsToForm(list) {
  if (!Array.isArray(list) || !list.length) return [];
  return list.map((line) => ({
    type: line.type || 'freeze_days',
    refId: line.refId ? String(line.refId?._id || line.refId) : '',
    quantity: String(line.quantity ?? 1),
    name: line.name || '',
  }));
}

export function promotionsFormToPayload(list) {
  if (!Array.isArray(list)) return [];
  return list
    .map((line) => {
      const type = line.type;
      if (!type) return null;
      const quantity = Math.max(1, Math.floor(Number(line.quantity) || 1));
      const needsRef = REF_TYPES.has(type);
      const refId = needsRef && line.refId ? String(line.refId) : null;
      if (needsRef && !refId) return null;
      return {
        type,
        refId,
        quantity,
        name: String(line.name || '').trim(),
      };
    })
    .filter(Boolean);
}

export function promotionsKey(list) {
  return promotionsFormToPayload(list)
    .map((l) => `${l.type}|${l.refId || ''}|${l.quantity}`)
    .sort()
    .join(';');
}

export function promotionsDiffer(a, b) {
  return promotionsKey(a) !== promotionsKey(b);
}

export function formatPromotionLine(line, t = (s) => s) {
  const qty = Number(line.quantity) || 1;
  const typeLabel = PROMOTION_TYPES.find((opt) => opt.value === line.type)?.label || line.type;
  if (line.type === 'package' || line.type === 'product') {
    return `${line.name || t(typeLabel)} × ${qty}`;
  }
  return `${qty} × ${t(typeLabel)}`;
}

/**
 * Editable list of promotional gift lines for a package.
 * @param {object} props
 * @param {Array} props.value
 * @param {(next: Array) => void} props.onChange
 * @param {boolean} [props.readOnly]
 * @param {string} [props.excludePackageId] - hide this package from gift-package picker
 * @param {string} [props.locationId] - branch for product picker
 * @param {string} [props.hint]
 */
export default function PackagePromotionsEditor({
  value = [],
  onChange,
  readOnly = false,
  excludePackageId = null,
  locationId = null,
  hint = null,
}) {
  const { t } = useI18n();
  const [packages, setPackages] = useState([]);
  const [products, setProducts] = useState([]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await getPackages({ catalog: 'all', limit: 200 });
        if (!cancelled) setPackages(res.data?.packages || []);
      } catch {
        if (!cancelled) setPackages([]);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    let cancelled = false;
    if (!locationId) {
      setProducts([]);
      return undefined;
    }
    (async () => {
      try {
        const res = await getRetailProducts({ locationId, active: true, limit: 200 });
        if (!cancelled) setProducts(res.data?.products || res.data?.items || []);
      } catch {
        if (!cancelled) setProducts([]);
      }
    })();
    return () => { cancelled = true; };
  }, [locationId]);

  const packageOptions = useMemo(
    () => packages.filter((pkg) => String(pkg._id) !== String(excludePackageId || '')),
    [packages, excludePackageId],
  );

  const setLine = (index, patch) => {
    if (readOnly || !onChange) return;
    const next = value.map((line, i) => (i === index ? { ...line, ...patch } : line));
    onChange(next);
  };

  const removeLine = (index) => {
    if (readOnly || !onChange) return;
    onChange(value.filter((_, i) => i !== index));
  };

  const addLine = () => {
    if (readOnly || !onChange) return;
    onChange([...(value || []), emptyPromotionLine()]);
  };

  return (
    <div style={{ marginTop: 8, paddingTop: 12, borderTop: '1px solid var(--border)' }}>
      <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--t2)', marginBottom: 4 }}>
        {t('Promotions')}
      </div>
      <p style={{ fontSize: 12, color: 'var(--t4)', margin: '0 0 10px', lineHeight: 1.4 }}>
        {hint || t('Gifts included with this package. Fulfilled automatically when assigned.')}
      </p>

      {(!value || value.length === 0) && (
        <p style={{ fontSize: 12, color: 'var(--t3)', margin: '0 0 8px' }}>
          {t('No promotional gifts yet.')}
        </p>
      )}

      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {(value || []).map((line, index) => {
          const needsRef = REF_TYPES.has(line.type);
          return (
            <div
              key={index}
              style={{
                display: 'grid',
                gridTemplateColumns: readOnly ? '1fr 80px' : '1.2fr 1.4fr 80px auto',
                gap: 8,
                alignItems: 'end',
                padding: '10px 12px',
                border: '1px solid var(--border)',
                borderRadius: 8,
                background: 'var(--card)',
              }}
            >
              <Select
                label={t('Type')}
                value={line.type}
                disabled={readOnly}
                onChange={(e) => {
                  const type = e.target.value;
                  setLine(index, {
                    type,
                    refId: REF_TYPES.has(type) ? line.refId : '',
                    name: REF_TYPES.has(type) ? line.name : '',
                  });
                }}
              >
                {PROMOTION_TYPES.map((opt) => (
                  <option key={opt.value} value={opt.value}>{t(opt.label)}</option>
                ))}
              </Select>

              {needsRef ? (
                <Select
                  label={line.type === 'product' ? t('Product') : t('Package')}
                  value={line.refId || ''}
                  disabled={readOnly}
                  onChange={(e) => {
                    const refId = e.target.value;
                    const options = line.type === 'product' ? products : packageOptions;
                    const found = options.find((item) => String(item._id) === String(refId));
                    setLine(index, { refId, name: found?.name || '' });
                  }}
                >
                  <option value="">
                    {line.type === 'product'
                      ? (locationId ? t('Select product…') : t('Select a branch first…'))
                      : t('Select package…')}
                  </option>
                  {(line.type === 'product' ? products : packageOptions).map((item) => (
                    <option key={item._id} value={String(item._id)}>{item.name}</option>
                  ))}
                </Select>
              ) : (
                <div style={{ fontSize: 12, color: 'var(--t3)', paddingBottom: 10 }}>
                  {t(PROMOTION_TYPES.find((opt) => opt.value === line.type)?.label || line.type)}
                </div>
              )}

              <Input
                label={t('Qty')}
                type="number"
                min="1"
                value={line.quantity}
                disabled={readOnly}
                onChange={(e) => setLine(index, { quantity: e.target.value })}
              />

              {!readOnly && (
                <Btn variant="ghost" size="sm" type="button" onClick={() => removeLine(index)}>
                  {t('Remove')}
                </Btn>
              )}
            </div>
          );
        })}
      </div>

      {!readOnly && (
        <div style={{ marginTop: 10 }}>
          <Btn variant="ghost" size="sm" type="button" onClick={addLine}>
            {t('Add promotional gift')}
          </Btn>
        </div>
      )}
    </div>
  );
}
