import { expectDomainError, makeWorld } from './helpers';

describe('basket', () => {
  it('prices a guest basket with the site country tax profile', async () => {
    const { domain } = makeWorld();
    const b = await domain.baskets.create(null, 'GBP', 'GB');
    const view = await domain.baskets.setItem(b.id, null, 'sofa', 2);
    expect(view.lines[0]).toMatchObject({ productId: 'sofa', quantity: 2, unitPriceMinor: 12000, lineAmountMinor: 24000 });
    expect(view.totals).toMatchObject({ totalMinor: 24000, taxMinor: 4000 });
    expect(view.itemCount).toBe(2);
  });

  it('re-prices items, tax and totals when the currency or country is switched', async () => {
    const { domain } = makeWorld();
    const b = await domain.baskets.create(null, 'GBP', 'GB');
    await domain.baskets.setItem(b.id, null, 'sofa', 1);
    const eur = await domain.baskets.update(b.id, null, { currency: 'EUR' });
    expect(eur.currency).toBe('EUR');
    expect(eur.lines[0].unitPriceMinor).toBe(13800); // 11500 * 1.20
    const ie = await domain.baskets.update(b.id, null, { country: 'IE' });
    expect(ie.taxRateBps).toBe(2300);
    expect(ie.lines[0].unitPriceMinor).toBe(14145); // 11500 * 1.23
    expect(ie.totals!.totalMinor).toBe(14145);
  });

  it('refuses to add a product without a price in the basket currency', async () => {
    const { domain } = makeWorld();
    const b = await domain.baskets.create(null, 'EUR', 'IE');
    await expectDomainError(domain.baskets.setItem(b.id, null, 'tv', 1), 'PRICE_NOT_AVAILABLE');
  });

  it('shows N/A totals when a basket item has no price after a currency switch', async () => {
    const { domain } = makeWorld();
    const b = await domain.baskets.create(null, 'GBP', 'GB');
    await domain.baskets.setItem(b.id, null, 'tv', 1);
    await domain.baskets.setItem(b.id, null, 'candle', 1);
    const view = await domain.baskets.update(b.id, null, { currency: 'EUR' });
    expect(view.available).toBe(false);
    expect(view.totals).toBeNull();
    expect(view.lines.find((l) => l.productId === 'tv')).toMatchObject({ available: false, unitPriceMinor: null });
    expect(view.lines.find((l) => l.productId === 'candle')!.unitPriceMinor).toBe(1380);
  });

  it('refuses quantities above stock unless backorders are allowed', async () => {
    const { domain } = makeWorld();
    const b = await domain.baskets.create(null, 'GBP', 'GB');
    await expectDomainError(domain.baskets.setItem(b.id, null, 'lamp', 2), 'OUT_OF_STOCK');
    const view = await domain.baskets.setItem(b.id, null, 'shelf', 3);
    expect(view.lines[0].backorderQuantity).toBe(2);
  });

  it('removes a line with quantity 0', async () => {
    const { domain } = makeWorld();
    const b = await domain.baskets.create(null, 'GBP', 'GB');
    await domain.baskets.setItem(b.id, null, 'sofa', 1);
    const view = await domain.baskets.setItem(b.id, null, 'sofa', 0);
    expect(view.lines).toHaveLength(0);
  });

  it("hides a customer's basket from other callers", async () => {
    const { domain } = makeWorld();
    const b = await domain.baskets.create('cust-ann', 'GBP', 'GB');
    await expectDomainError(domain.baskets.view(b.id, null), 'NOT_FOUND');
    await expectDomainError(domain.baskets.view(b.id, 'cust-ben'), 'NOT_FOUND');
    await expect(domain.baskets.view(b.id, 'cust-ann')).resolves.toBeDefined();
  });

  describe('merge on sign-in', () => {
    it('adopts the guest basket when the customer has none', async () => {
      const { domain } = makeWorld();
      const guest = await domain.baskets.create(null, 'EUR', 'IE');
      await domain.baskets.setItem(guest.id, null, 'sofa', 1);
      const res = await domain.auth.signIn('ann@example.com', guest.id);
      expect(res.basketId).toBe(guest.id);
      const view = await domain.baskets.view(guest.id, 'cust-ann');
      expect(view.customerId).toBe('cust-ann');
    });

    it('merges guest items into the existing basket, sums quantities (cap 99) and keeps the guest currency', async () => {
      const { domain, db } = makeWorld();
      const own = await domain.baskets.create('cust-ann', 'GBP', 'GB');
      await domain.baskets.setItem(own.id, 'cust-ann', 'sofa', 2);
      await domain.baskets.setItem(own.id, 'cust-ann', 'candle', 45);
      const guest = await domain.baskets.create(null, 'EUR', 'IE');
      await domain.baskets.setItem(guest.id, null, 'sofa', 3);
      await domain.baskets.setItem(guest.id, null, 'candle', 50);
      await domain.baskets.setItem(guest.id, null, 'phones', 1);

      const res = await domain.auth.signIn('ann@example.com', guest.id);
      expect(res.basketId).toBe(own.id);
      const view = await domain.baskets.view(own.id, 'cust-ann');
      expect(view.currency).toBe('EUR');
      expect(view.country).toBe('IE');
      expect(Object.fromEntries(view.lines.map((l) => [l.productId, l.quantity]))).toEqual({ sofa: 5, candle: 95, phones: 1 });
      expect(db.baskets.has(guest.id)).toBe(false);
    });

    it("ignores a basket id that belongs to another customer", async () => {
      const { domain } = makeWorld();
      const bens = await domain.baskets.create('cust-ben', 'EUR', 'IE');
      await domain.baskets.setItem(bens.id, 'cust-ben', 'sofa', 1);
      const res = await domain.auth.signIn('ann@example.com', bens.id);
      expect(res.basketId).toBeNull();
      expect((await domain.baskets.view(bens.id, 'cust-ben')).lines).toHaveLength(1);
    });
  });
});
