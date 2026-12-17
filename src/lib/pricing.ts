/**
 * Order totals in one place: subtotal, coupon discount and SST.
 * The database repeats the same math; this copy keeps the screen in step
 * before the order is saved.
 */
export type CouponKind = 'percent' | 'fixed';

export interface AppliedCoupon {
  code: string;
  kind: CouponKind;
  value: number;
  minSpendSen: number;
}

export interface PricedLine {
  priceSen: number;
  quantity: number;
  isAlcoholic?: boolean;
}

export const SST_STANDARD_PERCENT = 6;
export const SST_ALCOHOL_PERCENT = 8;

export function subtotalOf(lines: PricedLine[]): number {
  return lines.reduce((sum, line) => sum + line.priceSen * line.quantity, 0);
}

export function discountOf(coupon: AppliedCoupon | null, subtotalSen: number): number {
  if (!coupon || subtotalSen <= 0) return 0;
  if (subtotalSen < coupon.minSpendSen) return 0;
  const raw =
    coupon.kind === 'percent'
      ? Math.round((subtotalSen * coupon.value) / 100)
      : coupon.value;
  return Math.min(subtotalSen, Math.max(0, raw));
}

export function taxOf(
  lines: PricedLine[],
  taxEnabled: boolean,
  discountSen: number,
): number {
  if (!taxEnabled) return 0;
  const subtotal = subtotalOf(lines);
  if (subtotal <= 0) return 0;
  const nonAlcoholic = lines
    .filter((line) => !line.isAlcoholic)
    .reduce((sum, line) => sum + line.priceSen * line.quantity, 0);
  const taxable = Math.max(0, subtotal - discountSen);
  const taxableNon = Math.round((nonAlcoholic * taxable) / subtotal);
  const taxableAlcohol = taxable - taxableNon;
  return (
    Math.round((taxableNon * SST_STANDARD_PERCENT) / 100) +
    Math.round((taxableAlcohol * SST_ALCOHOL_PERCENT) / 100)
  );
}

export interface OrderTotals {
  subtotalSen: number;
  discountSen: number;
  taxSen: number;
  totalSen: number;
}

export function totalsOf(
  lines: PricedLine[],
  options: { taxEnabled: boolean; coupon: AppliedCoupon | null },
): OrderTotals {
  const subtotalSen = subtotalOf(lines);
  const discountSen = discountOf(options.coupon, subtotalSen);
  const taxSen = taxOf(lines, options.taxEnabled, discountSen);
  return {
    subtotalSen,
    discountSen,
    taxSen,
    totalSen: subtotalSen - discountSen + taxSen,
  };
}
