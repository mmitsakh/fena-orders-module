import type { Category, CouponResultDto } from '@fena/shared';
import type { CouponRec } from '../types';

export interface CouponContext {
  customerId: string | null;
  lineCategories: (Category | null)[];
  now: Date;
  maxCouponsPerOrder: number;
}

export interface CouponValidation {
  accepted: CouponRec[];
  results: CouponResultDto[];
}

export const normaliseCode = (code: string) => code.trim().toUpperCase();

/**
 * Pure coupon rules. Codes are checked in the order given:
 * - must exist, be active (single-use coupons are inactive while held/redeemed) and inside start/end dates
 *   (dates are checked directly; the "expired" flag is only maintained by the recurring job);
 * - owned coupons only for their owner;
 * - must match at least one basket line (category coupons need a line of that category);
 * - at most maxCouponsPerOrder; when more than one is allowed, at most one per category and one whole-order.
 */
export function validateCoupons(codes: string[], found: CouponRec[], ctx: CouponContext): CouponValidation {
  const byCode = new Map(found.map((c) => [c.code, c]));
  const accepted: CouponRec[] = [];
  const results: CouponResultDto[] = [];
  const seen = new Set<string>();

  for (const raw of codes) {
    const code = normaliseCode(raw);
    const reject = (error: string) => results.push({ code, accepted: false, error });
    if (seen.has(code)) {
      reject('Coupon already applied');
      continue;
    }
    seen.add(code);
    const c = byCode.get(code);
    if (!c) {
      reject('Coupon not found');
      continue;
    }
    if (c.ownerCustomerId && !ctx.customerId) {
      reject('Sign in to use this coupon');
      continue;
    }
    if (c.ownerCustomerId && c.ownerCustomerId !== ctx.customerId) {
      // Same message as unknown codes: do not reveal other customers' coupons.
      reject('Coupon not found');
      continue;
    }
    if (ctx.now < c.startDate) {
      reject('Coupon is not valid yet');
      continue;
    }
    if (ctx.now >= c.endDate) {
      reject('Coupon has expired');
      continue;
    }
    if (!c.isActive) {
      reject('Coupon has already been used');
      continue;
    }
    if (c.category !== null && !ctx.lineCategories.includes(c.category)) {
      reject(`Coupon only applies to ${c.category} and there is none in the basket`);
      continue;
    }
    if (c.category === null && ctx.lineCategories.length === 0) {
      reject('Basket is empty');
      continue;
    }
    if (accepted.length >= ctx.maxCouponsPerOrder) {
      reject(ctx.maxCouponsPerOrder === 1 ? 'Only one coupon can be used per order' : `At most ${ctx.maxCouponsPerOrder} coupons per order`);
      continue;
    }
    if (accepted.some((a) => a.category === c.category)) {
      reject(c.category === null ? 'Only one whole-order coupon per order' : `Only one ${c.category} coupon per order`);
      continue;
    }
    accepted.push(c);
    results.push({ code, accepted: true });
  }
  return { accepted, results };
}
