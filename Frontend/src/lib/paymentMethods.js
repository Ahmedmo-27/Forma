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

/** Unique payment methods on a plan/request, in ledger order. */
export function paymentMethodsFromPlan(plan) {
  if (!plan) return [];
  if (Array.isArray(plan.methods) && plan.methods.length) {
    return plan.methods.filter(Boolean);
  }
  const fromLedger = [];
  for (const entry of plan.payments || []) {
    if (entry?.method && !fromLedger.includes(entry.method)) fromLedger.push(entry.method);
  }
  if (fromLedger.length) return fromLedger;
  if (plan.method) return [plan.method];
  if (plan.primaryMethod) return [plan.primaryMethod];
  return [];
}

export function formatPaymentMethods(planOrMethods, t = (s) => s) {
  const methods = Array.isArray(planOrMethods)
    ? planOrMethods
    : paymentMethodsFromPlan(planOrMethods);
  if (!methods.length) return '—';
  return methods.map((m) => paymentMethodLabel(m, t)).join(', ');
}

/** Open deposit/installment plan that still needs settlement. */
export function isOpenPaymentPlan(plan) {
  return Boolean(
    plan
    && ['deposit', 'installments'].includes(plan.mode)
    && !['settled', 'waived', 'cancelled'].includes(plan.status)
  );
}
