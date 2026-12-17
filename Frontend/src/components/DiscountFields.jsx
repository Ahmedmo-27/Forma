import { useEffect, useState } from 'react';
import { Input } from './ui';
import { useI18n } from '../i18n/useI18n';
import { amountToPercent, percentToAmount } from '../lib/saleDiscount';

/**
 * Discount typed as a percent or as a fixed amount off `price`. The caller only holds the percent.
 * A typed amount stays fixed when the price changes; give it a `key` to forget that amount.
 */
export default function DiscountFields({ price, percent, onChange, label, hint, error }) {
  const { t } = useI18n();
  const [amount, setAmount] = useState(null); // null: the percent is what was typed
  const hasPrice = Number(price) > 0;

  useEffect(() => {
    if (amount !== null && hasPrice) onChange(amountToPercent(price, amount));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new price re-derives the percent
  }, [price]);

  return (
    <div className="grid-2">
      <Input
        label={label || t('Discount %')}
        type="number"
        min={0}
        max={100}
        step="any"
        value={percent}
        onChange={(e) => {
          setAmount(null);
          onChange(Math.min(100, Math.max(0, Number(e.target.value) || 0)));
        }}
        hint={hint}
        error={error}
      />
      <Input
        label={t('Discount amount')}
        type="number"
        min={0}
        step="any"
        value={hasPrice ? (amount ?? percentToAmount(price, percent)) : ''}
        onChange={(e) => {
          setAmount(e.target.value);
          onChange(amountToPercent(price, e.target.value));
        }}
        disabled={!hasPrice}
        hint={hasPrice ? undefined : t('Choose a package to enter an amount')}
      />
    </div>
  );
}
