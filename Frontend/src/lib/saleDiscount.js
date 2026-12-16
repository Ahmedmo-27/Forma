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
// Only renewalDiscountPercent is sent; 4 decimals so the amount survives a save and reload.
export function applyRenewalDiscountChange(next, key) {
  if (key === 'renewalDiscountPercent') {
    next.renewalDiscountAmount = undefined;
  } else if ((key === 'price' || key === 'renewalDiscountAmount') && next.renewalDiscountAmount !== undefined) {
    const price = Number(next.price) || 0;
    const amount = Math.min(price, Math.max(0, Number(next.renewalDiscountAmount) || 0));
    next.renewalDiscountPercent = price ? String(Number(((amount / price) * 100).toFixed(4))) : '0';
  }
  return next;
}

export function renewalDiscountAmountValue(form) {
  if (form.renewalDiscountAmount !== undefined) return form.renewalDiscountAmount;
  return String(Math.round(((Number(form.price) || 0) * (Number(form.renewalDiscountPercent) || 0)) / 100));
}

// Amount shown in the field when the form was loaded without one (e.g. an existing contract).
export function discountAmountValue(form) {
  if (form.discountAmount !== undefined) return form.discountAmount;
  const price = Number(form.price) || 0;
  const pct = Number(form.discountPercent) || 0;
  return String(Math.round((price * pct) / 100));
}
