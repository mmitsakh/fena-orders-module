import defaultData from '../src/seed/seed-data.json';
import { relativeDate, toSeedRecords, type SeedData } from '../src/seed/seed-records';

const now = new Date('2026-06-01T12:00:00.000Z');

/** Customers and products exactly as the brief (section 6) describes them, nothing more. */
const briefData: SeedData = {
  customers: [
    {
      id: 'c1',
      name: 'Ann Example',
      email: ' Ann@Example.com ',
      deliveryCountry: 'IE',
      orderCurrency: 'EUR',
      completedOrdersCount: 3,
      abandonedOrdersCount: 1,
      discountCoupons: [
        { code: 'ann10', expired: false, discountPercentage: 10, category: 'furniture' },
        { code: 'OLD', expired: true, discountPercentage: 50, category: null },
      ],
    },
  ],
  products: [
    { id: 'p1', name: 'Sofa', shortDescription: '', inStock: 2, allowSellingWhenOutOfStock: false, category: 'furniture', priceList: { gbpMinor: 10000 } },
  ],
};

describe("seed data in the brief's format", () => {
  it('maps customers, their discount coupons and products', () => {
    const r = toSeedRecords(briefData, now);
    expect(r.customers).toEqual([
      { id: 'c1', name: 'Ann Example', email: 'ann@example.com', deliveryCountry: 'IE', orderCurrency: 'EUR', completedOrdersCount: 3, abandonedOrdersCount: 1 },
    ]);
    expect(r.products).toEqual([
      { id: 'p1', name: 'Sofa', shortDescription: '', category: 'furniture', inStock: 2, allowSellingWhenOutOfStock: false, priceListGbpMinor: 10000, priceListEurMinor: null },
    ]);
    const [active, old] = r.coupons;
    // A customer's coupon is owned by that customer and single use unless the data says otherwise.
    expect(active).toMatchObject({ code: 'ANN10', ownerCustomerId: 'c1', isMultiUse: false, isActive: true, expired: false, category: 'furniture' });
    expect(active.endDate > now).toBe(true);
    // expired: true without dates ends in the past, so checkout rejects it too.
    expect(old).toMatchObject({ code: 'OLD', expired: true });
    expect(old.endDate < now).toBe(true);
    expect(r.addresses).toEqual([]);
    expect(r.settings).toEqual({ maxCouponsPerOrder: 1 });
  });

  it('loads the bundled seed file', () => {
    const r = toSeedRecords(defaultData as SeedData, now);
    expect(r.customers).toHaveLength(3);
    expect(r.products.length).toBeGreaterThan(10);
    expect(r.coupons.find((c) => c.code === 'ALEX25')?.ownerCustomerId).toBe(r.customers[0].id);
    expect(r.coupons.find((c) => c.code === 'WELCOME10')).toMatchObject({ ownerCustomerId: null, isMultiUse: true });
    expect(r.coupons.find((c) => c.code === 'OLD30')?.expired).toBe(true);
    expect(r.products.find((p) => p.id === 'tv-55')).toMatchObject({ priceListGbpMinor: 49900, priceListEurMinor: null });
  });

  it('reads relative and ISO dates', () => {
    expect(relativeDate('+15m', now).toISOString()).toBe('2026-06-01T12:15:00.000Z');
    expect(relativeDate('-1d', now).toISOString()).toBe('2026-05-31T12:00:00.000Z');
    expect(relativeDate('2027-01-01T00:00:00.000Z', now).toISOString()).toBe('2027-01-01T00:00:00.000Z');
    expect(() => relativeDate('soon', now)).toThrow(/Bad date/);
  });
});
