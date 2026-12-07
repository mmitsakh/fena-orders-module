import { basketDetailsSchema, checkoutSchema } from '@fena/shared';
import { basketFor, expectDomainError, makeWorld } from './helpers';

const newAddress = {
  firstName: 'Ann', lastName: 'Example', line1: '9 Quay Street', city: 'Cork', postcode: 'T12 0000', country: 'IE' as const, phone: '+353 21 000 000',
};

describe('delivery methods', () => {
  it('lists methods in display order, with the price in the requested currency', async () => {
    const w = makeWorld();
    const all = await w.domain.catalog.listDeliveryMethods();
    expect(all.map((m) => m.id)).toEqual(['standard', 'express']);
    expect(all[0]).not.toHaveProperty('priceMinor');
    expect(all[0]).not.toHaveProperty('sortOrder');
    const eur = await w.domain.catalog.listDeliveryMethods('EUR');
    expect(eur.map((m) => m.priceMinor)).toEqual(eur.map((m) => m.priceList.eurMinor));
  });
});

describe('basket checkout details', () => {
  it('starts empty, saves fields one at a time, and null clears', async () => {
    const w = makeWorld();
    const basketId = await basketFor(w, 'cust-ann', { sofa: 1 });
    expect((await w.domain.baskets.view(basketId, 'cust-ann')).details).toEqual({ delivery: null, billing: null, deliveryMethodId: null });

    await w.domain.baskets.updateDetails(basketId, 'cust-ann', { delivery: { savedAddressId: 'addr-ann-home' } });
    let view = await w.domain.baskets.updateDetails(basketId, 'cust-ann', { deliveryMethodId: 'express', billing: { address: newAddress } });
    expect(view.details).toEqual({
      delivery: { savedAddressId: 'addr-ann-home' },
      billing: { address: newAddress },
      deliveryMethodId: 'express',
    });

    view = await w.domain.baskets.updateDetails(basketId, 'cust-ann', { billing: null });
    expect(view.details.billing).toBeNull();
    expect(view.details.deliveryMethodId).toBe('express');
  });

  it("rejects another customer's saved address, an unknown method, and other people's baskets", async () => {
    const w = makeWorld();
    const basketId = await basketFor(w, 'cust-ann', { sofa: 1 });
    await expectDomainError(w.domain.baskets.updateDetails(basketId, 'cust-ann', { delivery: { savedAddressId: 'addr-ben-home' } }), 'NOT_FOUND');
    await expectDomainError(w.domain.baskets.updateDetails(basketId, 'cust-ann', { deliveryMethodId: 'teleport' }), 'NOT_FOUND');
    await expectDomainError(w.domain.baskets.updateDetails(basketId, 'cust-ben', { deliveryMethodId: 'standard' }), 'NOT_FOUND');
    expect((await w.domain.baskets.view(basketId, 'cust-ann')).details.deliveryMethodId).toBeNull();
  });

  it('checkout uses the saved details when the body leaves them out, then clears them', async () => {
    const w = makeWorld();
    const basketId = await basketFor(w, 'cust-ann', { sofa: 1 });
    await w.domain.baskets.updateDetails(basketId, 'cust-ann', {
      delivery: { address: newAddress, save: true },
      deliveryMethodId: 'express',
    });
    const req = checkoutSchema.parse({ basketId });
    const quote = await w.domain.checkout.quote('cust-ann', req);
    expect(quote).toMatchObject({ deliveryCountry: 'IE', deliveryMethodId: 'express', canPlaceOrder: true });

    const order = await w.domain.checkout.placeOrder('cust-ann', req);
    expect(order).toMatchObject({ deliveryCountry: 'IE', deliveryMethodName: 'Express' });
    expect(order.deliveryAddress.city).toBe('Cork');
    expect([...w.db.addresses.values()].filter((a) => a.customerId === 'cust-ann' && a.city === 'Cork')).toHaveLength(1);
    expect((await w.domain.baskets.view(basketId, 'cust-ann')).details).toEqual({ delivery: null, billing: null, deliveryMethodId: null });
  });

  it('a value in the checkout body wins over the saved one', async () => {
    const w = makeWorld();
    const basketId = await basketFor(w, 'cust-ann', { sofa: 1 });
    await w.domain.baskets.updateDetails(basketId, 'cust-ann', { delivery: { savedAddressId: 'addr-ann-dublin' }, deliveryMethodId: 'express' });
    const quote = await w.domain.checkout.quote(
      'cust-ann',
      checkoutSchema.parse({ basketId, delivery: { savedAddressId: 'addr-ann-home' }, deliveryMethodId: 'standard' }),
    );
    expect(quote).toMatchObject({ deliveryCountry: 'GB', deliveryMethodId: 'standard' });
  });

  it('asks for an address and a method when neither the body nor the basket has them', async () => {
    const w = makeWorld();
    const basketId = await basketFor(w, 'cust-ann', { sofa: 1 });
    await expectDomainError(w.domain.checkout.quote('cust-ann', checkoutSchema.parse({ basketId })), 'VALIDATION_FAILED');
    await w.domain.baskets.updateDetails(basketId, 'cust-ann', { delivery: { savedAddressId: 'addr-ann-home' } });
    await expectDomainError(w.domain.checkout.quote('cust-ann', checkoutSchema.parse({ basketId })), 'VALIDATION_FAILED');
  });

  it('accepts a saved address id or new address fields, in either shape', async () => {
    const parse = (delivery: unknown) => basketDetailsSchema.parse({ delivery }).delivery;
    expect(parse({ savedAddressId: 'addr-ann-home' })).toEqual({ savedAddressId: 'addr-ann-home' });
    expect(parse({ addressId: 'addr-ann-home' })).toEqual({ savedAddressId: 'addr-ann-home' });
    expect(parse({ address: newAddress, save: true })).toEqual({ address: newAddress, save: true });
    expect(parse({ ...newAddress, save: true })).toEqual({ address: newAddress, save: true });
    expect(parse({ ...newAddress })).toEqual({ address: newAddress });

    const bad = basketDetailsSchema.safeParse({ delivery: { firstName: 'Ann' } });
    expect(bad.success).toBe(false);
    expect(bad.error!.issues[0].message).toMatch(/savedAddressId/);

    const w = makeWorld();
    const basketId = await basketFor(w, 'cust-ann', { sofa: 1 });
    const flat = basketDetailsSchema.parse({ delivery: { ...newAddress }, billing: { addressId: 'addr-ann-home' }, deliveryMethodId: 'standard' });
    await w.domain.baskets.updateDetails(basketId, 'cust-ann', flat);
    const quote = await w.domain.checkout.quote('cust-ann', checkoutSchema.parse({ basketId }));
    expect(quote).toMatchObject({ deliveryCountry: 'IE', canPlaceOrder: true });
  });

  it('the request schema needs at least one field and accepts null to clear', () => {
    expect(basketDetailsSchema.safeParse({}).success).toBe(false);
    expect(basketDetailsSchema.safeParse({ deliveryMethodId: null }).success).toBe(true);
    expect(basketDetailsSchema.safeParse({ delivery: { savedAddressId: '' } }).success).toBe(false);
  });
});
