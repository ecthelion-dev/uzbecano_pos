export interface ReceiptAdjustments {
  discount: number;
  serviceFee: number;
  serviceFeePercent: number;
}

const amount = (value: unknown): number => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

/**
 * Taomlar summasi bilan jami orasidagi farq: chegirma va xizmat haqi.
 *
 * Foiz chekning o'z summasidan olinadi, kafening hozirgi sozlamasidan emas:
 * sozlama keyin o'zgarsa, eski chekda noto'g'ri foiz yozilib qolardi.
 */
export function receiptAdjustments(order: {
  total?: number;
  subtotal?: number;
  serviceFee?: number;
  discount?: number;
}): ReceiptAdjustments {
  const discount = amount(order.discount);
  const serviceFee = amount(order.serviceFee);
  const subtotal = amount(order.subtotal) || amount(order.total) - serviceFee + discount;
  return {
    discount,
    serviceFee,
    serviceFeePercent: subtotal > 0 ? Math.round((serviceFee / subtotal) * 100) : 0,
  };
}
