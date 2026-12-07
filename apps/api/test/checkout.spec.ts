import { setBasketItemSchema } from '@fena/shared';
import { DomainError } from '../src/domain/errors';
import { basketFor, checkoutReq, expectDomainError, makeWorld } from './helpers';

describe('order placement', () => {
  it('places an order atomically: stock, snapshot, outbox expiry row, empty basket', async () => {
    const w = makeWorld();
    const basketId = await basketFor(w, 'cust-ann', { sofa: 2, candle: 1 });
    const order = await w.domain.checkout.placeOrder(
      'cust-ann',
      checkoutReq(basketId, { couponCodes: ['WELCOME10'], deliveryMethodId: 'express' }),
    );
    expect(order.number).toBe('FEN-000001');
    expect(order).toMatchObject({
      status: 'pending_payment',
      paymentStatus: 'awaiting_payment',
      currency: 'GBP',
      deliveryCountry: 'GB',
      taxRateBps: 2000,
      taxationType: 'GROSS',
      deliveryMethodName: 'Express',
      subtotalMinor: 25200, // 2 x 12000 + 1200
      discountMinor: 2520,
      shippingMinor: 719,
      totalMinor: 23399,
      allowedActions: ['pay', 'cancel'],
    });
    expect(order.expiresAt).toBe('2026-06-01T12:10:00.000Z');
    expect(order.lines.map((l) => [l.productId, l.unitNetMinor, l.unitPriceMinor])).toEqual([
      ['sofa', 10000, 12000],
      ['candle', 1000, 1200],
    ]);
    expect(order.coupons).toEqual([
      { code: 'WELCOME10', discountPercentage: 10, category: null, discountMinor: 2520, status: 'held' },
    ]);
    expect(w.db.products.get('sofa')!.inStock).toBe(8);
    expect(w.db.products.get('candle')!.inStock).toBe(49);
    expect(w.db.outbox).toHaveLength(1);
    expect(w.db.outbox[0]).toMatchObject({ type: 'order.expire', payload: { orderId: order.id } });
    expect(w.db.outbox[0].runAt.toISOString()).toBe(order.expiresAt);
    expect((await w.domain.baskets.view(basketId, 'cust-ann')).lines).toHaveLength(0);
    expect(w.db.events.map((e) => e.type)).toEqual(['order_placed']);
  });

  it('tax follows the delivery country, not the site country', async () => {
    const w = makeWorld();
    const basketId = await basketFor(w, 'cust-ann', { sofa: 1 }, { currency: 'EUR', country: 'GB' });
    const order = await w.domain.checkout.placeOrder('cust-ann', checkoutReq(basketId, { savedAddressId: 'addr-ann-dublin' }));
    expect(order).toMatchObject({ deliveryCountry: 'IE', taxRateBps: 2300, totalMinor: 14145 });
    // billing defaults to the address marked as billing
    expect(order.billingAddress.city).toBe('London');
  });

  it('uses the delivery address as billing when no billing address is saved, and can save a new address', async () => {
    const w = makeWorld();
    const basketId = await basketFor(w, 'cust-ben', { sofa: 1 }, { currency: 'EUR', country: 'IE' });
    const address = {
      firstName: 'Ben', lastName: 'Example', line1: '1 New Street', city: 'Galway', postcode: 'H91 0000', country: 'IE' as const, phone: '+353 91 000 000',
    };
    const order = await w.domain.checkout.placeOrder('cust-ben', {
      basketId,
      delivery: { address, save: true },
      deliveryMethodId: 'standard',
      couponCodes: [],
    });
    expect(order.billingAddress.city).toBe('Galway');
    expect([...w.db.addresses.values()].filter((a) => a.customerId === 'cust-ben')).toHaveLength(2);
  });

  it('marks backordered units when selling beyond stock is allowed (inStock goes negative)', async () => {
    const w = makeWorld();
    const basketId = await basketFor(w, 'cust-ann', { shelf: 3 });
    const order = await w.domain.checkout.placeOrder('cust-ann', checkoutReq(basketId));
    expect(order.lines[0].backorderQuantity).toBe(2);
    expect(w.db.products.get('shelf')!.inStock).toBe(-2);
    expect(w.db.events[0].message).toContain('backorder: 2× Shelf');
  });

  it('blocks checkout when an item has no price in the basket currency (N/A)', async () => {
    const w = makeWorld();
    const basketId = await basketFor(w, 'cust-ann', { tv: 1 });
    await w.domain.baskets.update(basketId, 'cust-ann', { currency: 'EUR' });
    const quote = await w.domain.checkout.quote('cust-ann', checkoutReq(basketId));
    expect(quote.totals).toBeNull();
    expect(quote.canPlaceOrder).toBe(false);
    await expectDomainError(w.domain.checkout.placeOrder('cust-ann', checkoutReq(basketId)), 'PRICE_NOT_AVAILABLE');
    expect(w.db.products.get('tv')!.inStock).toBe(5);
  });

  it('refuses an empty basket and a basket that is not the customer’s', async () => {
    const w = makeWorld();
    const basketId = await basketFor(w, 'cust-ann', {});
    await expectDomainError(w.domain.checkout.placeOrder('cust-ann', checkoutReq(basketId)), 'BASKET_EMPTY');
    await expectDomainError(w.domain.checkout.placeOrder('cust-ben', checkoutReq(basketId)), 'NOT_FOUND');
  });

  it('last-unit race: exactly one of two concurrent orders gets the last lamp, the other rolls back', async () => {
    const w = makeWorld();
    const annBasket = await basketFor(w, 'cust-ann', { lamp: 1, sofa: 1 });
    const benBasket = await basketFor(w, 'cust-ben', { lamp: 1, sofa: 1 }, { currency: 'EUR', country: 'IE' });
    const results = await Promise.allSettled([
      w.domain.checkout.placeOrder('cust-ann', checkoutReq(annBasket)),
      w.domain.checkout.placeOrder('cust-ben', { ...checkoutReq(benBasket), delivery: { savedAddressId: 'addr-ben-home' } }),
    ]);
    const ok = results.filter((r) => r.status === 'fulfilled');
    const failed = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(ok).toHaveLength(1);
    expect(failed).toHaveLength(1);
    expect(failed[0].reason).toBeInstanceOf(DomainError);
    expect(failed[0].reason.code).toBe('OUT_OF_STOCK');
    expect(w.db.products.get('lamp')!.inStock).toBe(0);
    // the loser's sofa decrement was rolled back: 10 - 1
    expect(w.db.products.get('sofa')!.inStock).toBe(9);
    expect(w.db.orders.size).toBe(1);
    expect(w.db.outbox).toHaveLength(1);
  });

  it('coupon race: a single-use coupon is won by one order; the other rolls back completely', async () => {
    const w = makeWorld();
    const annBasket = await basketFor(w, 'cust-ann', { phones: 1 });
    const benBasket = await basketFor(w, 'cust-ben', { phones: 1 }, { currency: 'EUR', country: 'IE' });
    const results = await Promise.allSettled([
      w.domain.checkout.placeOrder('cust-ann', checkoutReq(annBasket, { couponCodes: ['TECH15'] })),
      w.domain.checkout.placeOrder('cust-ben', {
        ...checkoutReq(benBasket, { couponCodes: ['TECH15'] }),
        delivery: { savedAddressId: 'addr-ben-home' },
      }),
    ]);
    const failed = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(failed).toHaveLength(1);
    expect(failed[0].reason.code).toBe('COUPON_UNAVAILABLE');
    expect(w.db.products.get('phones')!.inStock).toBe(19);
    expect(w.db.couponOrders).toHaveLength(1);
    expect(w.db.coupons.get('c-tech')!.isActive).toBe(false);
    // the losing basket keeps its items
    const loserBasket = results[0].status === 'rejected' ? annBasket : benBasket;
    expect(w.db.baskets.get(loserBasket)!.items).toHaveLength(1);
  });

  it('enforces the 1-99 quantity range per line (request schema) and stock limits (basket)', async () => {
    expect(setBasketItemSchema.safeParse({ productId: 'candle', quantity: 99 }).success).toBe(true);
    expect(setBasketItemSchema.safeParse({ productId: 'candle', quantity: 100 }).success).toBe(false);
    expect(setBasketItemSchema.safeParse({ productId: 'candle', quantity: -1 }).success).toBe(false);
    expect(setBasketItemSchema.safeParse({ productId: 'candle', quantity: 1.5 }).success).toBe(false);
    const w = makeWorld();
    const basketId = await basketFor(w, 'cust-ann', {});
    await expect(w.domain.baskets.setItem(basketId, 'cust-ann', 'candle', 51)).rejects.toMatchObject({ code: 'OUT_OF_STOCK' });
  });
});

describe('cancel and expiry', () => {
  it('customer cancel releases stock and coupons and is only allowed while pending', async () => {
    const w = makeWorld();
    const basketId = await basketFor(w, 'cust-ann', { lamp: 1 });
    const order = await w.domain.checkout.placeOrder('cust-ann', checkoutReq(basketId, { couponCodes: ['ANN25'] }));
    expect(w.db.coupons.get('c-ann')!.isActive).toBe(false);
    const cancelled = await w.domain.orders.cancel('cust-ann', order.id);
    expect(cancelled).toMatchObject({ status: 'cancelled', paymentStatus: 'cancelled', allowedActions: [] });
    expect(w.db.products.get('lamp')!.inStock).toBe(1);
    expect(w.db.coupons.get('c-ann')!.isActive).toBe(true);
    expect(w.db.customers.get('cust-ann')!.abandonedOrdersCount).toBe(0);
    await expectDomainError(w.domain.orders.cancel('cust-ann', order.id), 'INVALID_STATE');
    await expectDomainError(w.domain.orders.cancel('cust-ben', order.id), 'NOT_FOUND');
  });

  it('expiry only happens after expiresAt, releases stock, counts an abandoned order and is idempotent', async () => {
    const w = makeWorld();
    const basketId = await basketFor(w, 'cust-ann', { lamp: 1, shelf: 2 });
    const order = await w.domain.checkout.placeOrder('cust-ann', checkoutReq(basketId));
    expect(w.db.products.get('shelf')!.inStock).toBe(-1);

    expect(await w.domain.orders.expire(order.id)).toBe(false); // too early
    w.clock.advanceMinutes(10);
    expect(await w.domain.orders.expire(order.id)).toBe(true);
    expect(await w.domain.orders.expire(order.id)).toBe(false); // second delivery is a no-op

    expect(w.db.orders.get(order.id)).toMatchObject({ status: 'expired', paymentStatus: 'expired' });
    expect(w.db.products.get('lamp')!.inStock).toBe(1);
    expect(w.db.products.get('shelf')!.inStock).toBe(1);
    expect(w.db.customers.get('cust-ann')!.abandonedOrdersCount).toBe(1);
  });

  it('the sweeper expires overdue orders the delayed job missed', async () => {
    const w = makeWorld();
    const a = await w.domain.checkout.placeOrder('cust-ann', checkoutReq(await basketFor(w, 'cust-ann', { sofa: 1 })));
    w.clock.advanceMinutes(5);
    const b = await w.domain.checkout.placeOrder('cust-ann', checkoutReq(await basketFor(w, 'cust-ann', { sofa: 1 })));
    w.clock.advanceMinutes(6);
    expect(await w.domain.orders.sweepExpired()).toBe(1);
    expect(w.db.orders.get(a.id)!.status).toBe('expired');
    expect(w.db.orders.get(b.id)!.status).toBe('pending_payment');
  });
});
