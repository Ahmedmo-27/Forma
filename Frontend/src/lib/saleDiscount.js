/** Percent for a fixed amount off the price. 4 decimals, so the amount survives a save and reload. */
export function amountToPercent(price, amount) {
  const base = Number(price) || 0;
  if (base <= 0) return 0;
  const off = Math.min(base, Math.max(0, Number(amount) || 0));
  return Number(((off / base) * 100).toFixed(4));
}

export function percentToAmount(price, percent) {
  return Math.round(((Number(price) || 0) * (Number(percent) || 0)) / 100);
}

/** Percent as shown to people: at most 2 decimals. */
export function roundPercent(percent) {
  return Number((Number(percent) || 0).toFixed(2));
}

/** Shop checkout: money off the subtotal. A typed percent follows the cart, a typed amount stays. */
export function cartDiscount(subtotal, { amount, percent }) {
  const off = percent !== '' ? (subtotal * Math.min(100, Math.max(0, Number(percent) || 0))) / 100 : Number(amount) || 0;
  return Math.round(Math.min(Math.max(off, 0), subtotal) * 100) / 100;
}

// Sale discount can be typed as a percent or a fixed amount; both stay in sync and drive pricePaid.
// Only discountPercent is sent to the API; discountAmount is form-only.
export function applyDiscountChange(next, key) {
  if (key !== 'price' && key !== 'discountPercent' && key !== 'discountAmount') return next;
  const price = Number(next.price) || 0;
  if (key === 'discountAmount') {
    const amount = Math.min(price, Math.max(0, Number(next.discountAmount) || 0));
    next.discountPercent = price ? String(Number(((amount / price) * 100).toFixed(2))) : '0';
    next.pricePaid = String(Math.round(price - amount));
    return next;
  }
  const pct = Math.min(100, Math.max(0, Number(next.discountPercent) || 0));
  next.pricePaid = String(Math.round(price * (1 - pct / 100)));
  next.discountAmount = String(Math.round((price * pct) / 100));
  return next;
}

// Renewal discount: same pairing, but a typed amount stays fixed when the price changes.
// Only renewalDiscountPercent is sent.
export function applyRenewalDiscountChange(next, key) {
  if (key === 'renewalDiscountPercent') {
    next.renewalDiscountAmount = undefined;
  } else if ((key === 'price' || key === 'renewalDiscountAmount') && next.renewalDiscountAmount !== undefined) {
    next.renewalDiscountPercent = String(amountToPercent(next.price, next.renewalDiscountAmount));
  }
  return next;
}

export function renewalDiscountAmountValue(form) {
  if (form.renewalDiscountAmount !== undefined) return form.renewalDiscountAmount;
  return String(percentToAmount(form.price, form.renewalDiscountPercent));
}

// Amount shown in the field when the form was loaded without one (e.g. an existing contract).
export function discountAmountValue(form) {
  if (form.discountAmount !== undefined) return form.discountAmount;
  return String(percentToAmount(form.price, form.discountPercent));
}
