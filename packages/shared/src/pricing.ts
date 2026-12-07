import type { Category, TaxationType } from './enums';

/**
 * Pure, integer-only price calculator. All money values are minor units (pence / cents).
 * Tax rates are basis points (20% = 2000) so that no floating point is involved anywhere.
 *
 * NET taxation:
 *   net_i  = unit * qty
 *   disc_i = round(net_i * p / 100) (per coupon covering the line, applied sequentially)
 *   tax    = round((sum net - sum disc + ship) * r)
 *   total  = sum net - sum disc + ship + tax
 * GROSS taxation:
 *   g_i    = round(unit * (1 + r)) * qty
 *   disc_i = computed on the gross line amount
 *   total  = sum g - sum disc + round(ship * (1 + r))
 *   tax    = total - round(total / (1 + r))
 * Shipping is taxed at the goods rate and is never discounted.
 */

export interface PricingLineInput {
  key: string;
  /** Net unit price in the basket currency; null when the product has no price in that currency. */
  unitNetMinor: number | null;
  quantity: number;
  category: Category | null;
}

export interface PricingCouponInput {
  code: string;
  discountPercentage: number;
  /** null = whole order (all lines, never shipping). */
  category: Category | null;
}

export interface PricingInput {
  lines: PricingLineInput[];
  shippingNetMinor: number;
  taxRateBps: number;
  taxationType: TaxationType;
  coupons?: PricingCouponInput[];
}

export interface PricedLine {
  key: string;
  quantity: number;
  category: Category | null;
  unitNetMinor: number | null;
  /** Unit price as displayed: net for NET taxation, gross for GROSS taxation. */
  unitPriceMinor: number | null;
  /** unitPrice * quantity, before discount. */
  lineAmountMinor: number | null;
  discountMinor: number;
  available: boolean;
  appliedCoupons: string[];
}

export interface CouponDiscount {
  code: string;
  discountMinor: number;
}

export interface PriceTotals {
  subtotalMinor: number;
  discountMinor: number;
  shippingMinor: number;
  taxMinor: number;
  totalMinor: number;
}

export interface PricingResult {
  /** false when at least one line has no price in the current currency (totals are then N/A). */
  available: boolean;
  taxationType: TaxationType;
  taxRateBps: number;
  lines: PricedLine[];
  couponDiscounts: CouponDiscount[];
  totals: PriceTotals | null;
}

const BPS = 10_000;

/** Integer division rounded half-up, for non-negative numerator and positive denominator. */
export function roundDiv(numerator: number, denominator: number): number {
  if (!Number.isInteger(numerator) || !Number.isInteger(denominator)) {
    throw new Error('roundDiv expects integers');
  }
  if (denominator <= 0) throw new Error('denominator must be positive');
  if (numerator < 0) return -roundDiv(-numerator, denominator);
  return Math.floor((2 * numerator + denominator) / (2 * denominator));
}

/** round(amount * (1 + r)) */
export function grossUp(amountMinor: number, taxRateBps: number): number {
  return roundDiv(amountMinor * (BPS + taxRateBps), BPS);
}

/** Coupons ordered deterministically: category coupons first, then whole-order coupons. */
export function orderCouponsForApplication<T extends { category: Category | null }>(coupons: T[]): T[] {
  return [...coupons.filter((c) => c.category !== null), ...coupons.filter((c) => c.category === null)];
}

export function couponCoversLine(coupon: { category: Category | null }, line: { category: Category | null }) {
  return coupon.category === null || coupon.category === line.category;
}

export function priceBasket(input: PricingInput): PricingResult {
  const { taxRateBps, taxationType } = input;
  if (!Number.isInteger(taxRateBps) || taxRateBps < 0) throw new Error('invalid tax rate');
  if (!Number.isInteger(input.shippingNetMinor) || input.shippingNetMinor < 0) throw new Error('invalid shipping');
  const coupons = orderCouponsForApplication(input.coupons ?? []);
  const couponTotals = new Map<string, number>(coupons.map((c) => [c.code, 0]));

  const lines: PricedLine[] = input.lines.map((line) => {
    if (!Number.isInteger(line.quantity) || line.quantity < 1) throw new Error('invalid quantity');
    if (line.unitNetMinor === null) {
      return {
        key: line.key,
        quantity: line.quantity,
        category: line.category,
        unitNetMinor: null,
        unitPriceMinor: null,
        lineAmountMinor: null,
        discountMinor: 0,
        available: false,
        appliedCoupons: [],
      };
    }
    const unitPrice = taxationType === 'NET' ? line.unitNetMinor : grossUp(line.unitNetMinor, taxRateBps);
    const lineAmount = unitPrice * line.quantity;
    // Sequential application: each coupon discounts what is left of the line, capped at 100%.
    let remaining = lineAmount;
    const applied: string[] = [];
    for (const coupon of coupons) {
      if (!couponCoversLine(coupon, line)) continue;
      const pct = Math.min(Math.max(coupon.discountPercentage, 0), 100);
      const disc = Math.min(roundDiv(remaining * pct, 100), remaining);
      remaining -= disc;
      couponTotals.set(coupon.code, (couponTotals.get(coupon.code) ?? 0) + disc);
      applied.push(coupon.code);
    }
    return {
      key: line.key,
      quantity: line.quantity,
      category: line.category,
      unitNetMinor: line.unitNetMinor,
      unitPriceMinor: unitPrice,
      lineAmountMinor: lineAmount,
      discountMinor: lineAmount - remaining,
      available: true,
      appliedCoupons: applied,
    };
  });

  const available = lines.every((l) => l.available);
  const couponDiscounts = coupons.map((c) => ({ code: c.code, discountMinor: couponTotals.get(c.code) ?? 0 }));
  if (!available) {
    return { available, taxationType, taxRateBps, lines, couponDiscounts, totals: null };
  }

  const subtotal = lines.reduce((s, l) => s + (l.lineAmountMinor ?? 0), 0);
  const discount = lines.reduce((s, l) => s + l.discountMinor, 0);
  let totals: PriceTotals;
  if (taxationType === 'NET') {
    const shipping = input.shippingNetMinor;
    const taxable = subtotal - discount + shipping;
    const tax = roundDiv(taxable * taxRateBps, BPS);
    totals = { subtotalMinor: subtotal, discountMinor: discount, shippingMinor: shipping, taxMinor: tax, totalMinor: taxable + tax };
  } else {
    const shipping = grossUp(input.shippingNetMinor, taxRateBps);
    const total = subtotal - discount + shipping;
    const tax = total - roundDiv(total * BPS, BPS + taxRateBps);
    totals = { subtotalMinor: subtotal, discountMinor: discount, shippingMinor: shipping, taxMinor: tax, totalMinor: total };
  }
  return { available, taxationType, taxRateBps, lines, couponDiscounts, totals };
}

export function formatMoney(minor: number | null | undefined, currency: string): string {
  if (minor === null || minor === undefined) return 'N/A';
  const sign = minor < 0 ? '-' : '';
  const abs = Math.abs(minor);
  const symbol = currency === 'GBP' ? '£' : currency === 'EUR' ? '€' : `${currency} `;
  return `${sign}${symbol}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

export function formatOrderNumber(seq: number): string {
  return `FEN-${String(seq).padStart(6, '0')}`;
}
