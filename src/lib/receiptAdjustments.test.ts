import { describe, it, expect } from 'vitest';
import { receiptAdjustments } from './receiptAdjustments';

describe('receiptAdjustments', () => {
  it('xizmat haqi va foizini chekning o‘zidan oladi', () => {
    expect(receiptAdjustments({ subtotal: 45_000, serviceFee: 4_500, total: 49_500 })).toEqual({
      discount: 0,
      serviceFee: 4_500,
      serviceFeePercent: 10,
    });
  });

  it('chegirmani serverdagi `discount` maydonidan oladi', () => {
    const r = receiptAdjustments({ subtotal: 100_000, serviceFee: 10_000, discount: 20_000, total: 90_000 });
    expect(r).toEqual({ discount: 20_000, serviceFee: 10_000, serviceFeePercent: 10 });
  });

  it('subtotal yo‘q eski chekda foizni jamidan tiklaydi', () => {
    expect(receiptAdjustments({ serviceFee: 4_500, total: 49_500 }).serviceFeePercent).toBe(10);
  });

  it('maydonlar yo‘q yoki buzilgan bo‘lsa nol qaytaradi', () => {
    const nol = { discount: 0, serviceFee: 0, serviceFeePercent: 0 };
    expect(receiptAdjustments({ total: 45_000 })).toEqual(nol);
    expect(receiptAdjustments({ total: 45_000, serviceFee: NaN, discount: -5 })).toEqual(nol);
  });
});
