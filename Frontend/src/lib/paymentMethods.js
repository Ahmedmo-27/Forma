/** Canonical payment methods shared by member package plans and platform billing. */
export const PAYMENT_METHODS = [
  { value: 'visa', label: 'Visa' },
  { value: 'cash', label: 'Cash' },
  { value: 'instapay_bank_transfer', label: 'Instapay/Bank Transfer' },
];

export const PAYMENT_METHOD_VALUES = PAYMENT_METHODS.map((m) => m.value);

export function paymentMethodLabel(value, t = (s) => s) {
  const found = PAYMENT_METHODS.find((m) => m.value === value);
  if (found) return t(found.label);
  if (value === 'card') return t('Visa');
  if (value === 'transfer' || value === 'bank_transfer') return t('Instapay/Bank Transfer');
  if (value === 'other') return t('Other');
  return value ? String(value) : '—';
}
