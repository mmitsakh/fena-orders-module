import { validateCoupons } from '../src/domain/services/coupon-rules';
import { basketFor, checkoutReq, loadCoupons, makeWorld } from './helpers';

const now = new Date('2026-06-01T12:00:00.000Z');
const all = loadCoupons();
const ctx = (over: Partial<Parameters<typeof validateCoupons>[2]> = {}) => ({
  customerId: 'cust-ann',
  lineCategories: ['furniture', 'electronics', null] as any[],
  now,
  maxCouponsPerOrder: 1,
  ...over,
});
const errorOf = (codes: string[], c = ctx()) => validateCoupons(codes, all, c).results.map((r) => r.error ?? 'ok');

describe('coupon rules', () => {
  it('accepts a valid whole-order coupon, case-insensitively', () => {
    const v = validateCoupons(['welcome10'], all, ctx());
    expect(v.accepted.map((c) => c.code)).toEqual(['WELCOME10']);
  });

  it('rejects unknown codes and hides coupons owned by someone else', () => {
    expect(errorOf(['NOPE'])).toEqual(['Coupon not found']);
    expect(errorOf(['ANN25'], ctx({ customerId: 'cust-ben' }))).toEqual(['Coupon not found']);
    expect(errorOf(['ANN25'], ctx({ customerId: null }))).toEqual(['Sign in to use this coupon']);
    expect(errorOf(['ANN25'])).toEqual(['ok']);
  });

  it('checks start and end dates directly (not the expired flag)', () => {
    expect(errorOf(['OLD30'])).toEqual(['Coupon has expired']);
    expect(errorOf(['SOON40'])).toEqual(['Coupon is not valid yet']);
    expect(errorOf(['SOON40'], ctx({ now: new Date('2026-07-15T00:00:00Z') }))).toEqual(['ok']);
    // end date is exclusive
    expect(errorOf(['OLD30'], ctx({ now: new Date('2026-05-01T00:00:00Z') }))).toEqual(['Coupon has expired']);
  });

  it('rejects a single-use coupon that is currently held or redeemed', () => {
    const used = all.map((c) => (c.code === 'TECH15' ? { ...c, isActive: false } : c));
    expect(validateCoupons(['TECH15'], used, ctx()).results[0].error).toBe('Coupon has already been used');
  });

  it('rejects a category coupon that matches no line', () => {
    expect(errorOf(['TECH15'], ctx({ lineCategories: ['furniture', null] }))).toEqual([
      'Coupon only applies to electronics and there is none in the basket',
    ]);
  });

  it('allows one coupon per order by default', () => {
    expect(errorOf(['WELCOME10', 'FURN20'])).toEqual(['ok', 'Only one coupon can be used per order']);
  });

  it('when more are allowed: at most one per category plus one whole-order', () => {
    const c = ctx({ maxCouponsPerOrder: 3 });
    expect(errorOf(['FURN20', 'TECH15', 'WELCOME10'], c)).toEqual(['ok', 'ok', 'ok']);
    expect(errorOf(['TECH15', 'GADGET5'], c)).toEqual(['ok', 'Only one electronics coupon per order']);
    expect(errorOf(['WELCOME10', 'ANN25'], c)).toEqual(['ok', 'Only one whole-order coupon per order']);
    expect(errorOf(['FURN20', 'furn20'], c)).toEqual(['ok', 'Coupon already applied']);
  });
});

describe('coupons at checkout', () => {
  it('quote reports per-coupon results and discount', async () => {
    const w = makeWorld();
    const basketId = await basketFor(w, 'cust-ann', { sofa: 1, phones: 1 });
    const q = await w.domain.checkout.quote('cust-ann', checkoutReq(basketId, { couponCodes: ['FURN20'] }));
    expect(q.coupons).toEqual([{ code: 'FURN20', accepted: true, discountMinor: 2400 }]);
    expect(q.totals!.discountMinor).toBe(2400);
    expect(q.canPlaceOrder).toBe(true);
    const bad = await w.domain.checkout.quote('cust-ann', checkoutReq(basketId, { couponCodes: ['OLD30'] }));
    expect(bad.canPlaceOrder).toBe(false);
    expect(bad.totals!.discountMinor).toBe(0);
  });

  it('single-use coupon is deactivated on placement and reactivated when the order expires', async () => {
    const w = makeWorld();
    const basketId = await basketFor(w, 'cust-ann', { phones: 1 });
    const order = await w.domain.checkout.placeOrder('cust-ann', checkoutReq(basketId, { couponCodes: ['TECH15'] }));
    expect(w.db.coupons.get('c-tech')!.isActive).toBe(false);
    expect(w.db.couponOrders).toEqual([{ couponId: 'c-tech', orderId: order.id, status: 'held' }]);

    w.clock.advanceMinutes(11);
    expect(await w.domain.orders.expire(order.id)).toBe(true);
    expect(w.db.coupons.get('c-tech')!.isActive).toBe(true);
    expect(w.db.couponOrders[0].status).toBe('released');
  });

  it('owned coupon can only be used by its owner', async () => {
    const w = makeWorld();
    const basketId = await basketFor(w, 'cust-ben', { sofa: 1 }, { currency: 'EUR', country: 'IE' });
    const p = w.domain.checkout.placeOrder('cust-ben', {
      ...checkoutReq(basketId, { couponCodes: ['ANN25'] }),
      delivery: { savedAddressId: 'addr-ben-home' },
    });
    await expect(p).rejects.toMatchObject({ code: 'COUPON_REJECTED', message: 'Coupon not found' });
  });
});
