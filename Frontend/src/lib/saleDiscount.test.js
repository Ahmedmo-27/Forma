import { describe, it, expect } from 'vitest';
import { applyDiscountChange, discountAmountValue, applyRenewalDiscountChange, renewalDiscountAmountValue, amountToPercent, percentToAmount, cartDiscount } from './saleDiscount';

describe('applyDiscountChange', () => {
  it('fixed amount sets percent and pricePaid', () => {
    const f = applyDiscountChange({ price: '1500', discountAmount: '100' }, 'discountAmount');
    expect(f.pricePaid).toBe('1400');
    expect(f.discountPercent).toBe('6.67');
  });
  it('amount above price is capped', () => {
    const f = applyDiscountChange({ price: '500', discountAmount: '900' }, 'discountAmount');
    expect(f.pricePaid).toBe('0');
    expect(f.discountPercent).toBe('100');
  });
  it('percent sets amount and pricePaid', () => {
    const f = applyDiscountChange({ price: '1000', discountPercent: '15' }, 'discountPercent');
    expect(f.pricePaid).toBe('850');
    expect(f.discountAmount).toBe('150');
  });
  it('other keys are untouched', () => {
    expect(applyDiscountChange({ price: '1000', pricePaid: '3' }, 'name').pricePaid).toBe('3');
  });
  it('derives amount for loaded forms', () => {
    expect(discountAmountValue({ price: '2000', discountPercent: '10' })).toBe('200');
  });
});

describe('amount and percent', () => {
  it('a typed amount survives the round trip', () => {
    for (const [price, amount] of [[1500, 100], [2999, 333], [120000, 12345]]) {
      expect(percentToAmount(price, amountToPercent(price, amount))).toBe(amount);
    }
    expect(amountToPercent(500, 900)).toBe(100);
    expect(amountToPercent(0, 50)).toBe(0);
  });
  it('cart percent follows the subtotal, cart amount stays and is capped', () => {
    expect(cartDiscount(99.99, { amount: '', percent: '10' })).toBe(10);
    expect(cartDiscount(200, { amount: '', percent: '10' })).toBe(20);
    expect(cartDiscount(200, { amount: '15.5', percent: '' })).toBe(15.5);
    expect(cartDiscount(10, { amount: '15', percent: '' })).toBe(10);
    expect(cartDiscount(10, { amount: '', percent: '' })).toBe(0);
  });
});

describe('applyRenewalDiscountChange', () => {
  it('typed amount stays fixed when the price changes, sale fields untouched', () => {
    const f = applyRenewalDiscountChange({ price: '1500', pricePaid: '1500', renewalDiscountAmount: '100' }, 'renewalDiscountAmount');
    expect(f.renewalDiscountPercent).toBe('6.6667');
    const g = applyRenewalDiscountChange({ ...f, price: '2000' }, 'price');
    expect(g).toMatchObject({ renewalDiscountPercent: '5', renewalDiscountAmount: '100', pricePaid: '1500' });
  });
  it('typed percent drives the amount again', () => {
    const f = applyRenewalDiscountChange({ price: '1000', renewalDiscountAmount: '100', renewalDiscountPercent: '15' }, 'renewalDiscountPercent');
    expect(renewalDiscountAmountValue(f)).toBe('150');
  });
  it('amount survives save and reload, and is capped at the price', () => {
    const f = applyRenewalDiscountChange({ price: '30000', renewalDiscountAmount: '333' }, 'renewalDiscountAmount');
    expect(renewalDiscountAmountValue({ price: '30000', renewalDiscountPercent: f.renewalDiscountPercent })).toBe('333');
    expect(applyRenewalDiscountChange({ price: '500', renewalDiscountAmount: '900' }, 'renewalDiscountAmount').renewalDiscountPercent).toBe('100');
  });
});
