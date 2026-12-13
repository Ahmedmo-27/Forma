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

// Amount shown in the field when the form was loaded without one (e.g. an existing contract).
export function discountAmountValue(form) {
  if (form.discountAmount !== undefined) return form.discountAmount;
  const price = Number(form.price) || 0;
  const pct = Number(form.discountPercent) || 0;
  return String(Math.round((price * pct) / 100));
}
