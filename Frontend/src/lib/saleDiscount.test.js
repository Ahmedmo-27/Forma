import { describe, it, expect } from 'vitest';
import { applyDiscountChange, discountAmountValue } from './saleDiscount';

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
