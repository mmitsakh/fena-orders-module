import fixture from './fixtures/store.json';
import { Domain } from '../src/domain/domain';
import { InMemoryDb, InMemoryStore } from '../src/domain/infra/in-memory-store';
import type { DomainConfig } from '../src/domain/config';
import type { CouponRec } from '../src/domain/types';
import { DomainError } from '../src/domain/errors';

export class FakeClock {
  constructor(public current: Date) {}
  now = () => new Date(this.current);
  advanceMinutes(m: number) {
    this.current = new Date(this.current.getTime() + m * 60_000);
  }
}

export const testConfig: DomainConfig = {
  orderExpiryMinutes: 10,
  authTokenSecret: 'test-secret',
  emailMaxAttempts: 3,
  emailBackoffMs: 30_000,
};

export function loadCoupons(): CouponRec[] {
  return fixture.coupons.map((c) => ({
    ...c,
    category: c.category as CouponRec['category'],
    startDate: new Date(c.startDate),
    endDate: new Date(c.endDate),
  }));
}

/** Fresh in-memory world built from the JSON fixture. */
export function makeWorld(overrides: { maxCouponsPerOrder?: number } = {}) {
  const clock = new FakeClock(new Date(fixture.now));
  const db = new InMemoryDb(
    {
      customers: fixture.customers as any,
      addresses: fixture.addresses as any,
      products: fixture.products as any,
      taxProfiles: fixture.taxProfiles as any,
      deliveryMethods: fixture.deliveryMethods,
      settings: { ...fixture.settings, ...overrides },
      coupons: loadCoupons(),
    },
    clock.now,
  );
  const store = new InMemoryStore(db);
  const domain = new Domain({ store, clock, config: testConfig });
  return { clock, db, store, domain };
}

export type World = ReturnType<typeof makeWorld>;

/** Signs in and fills the customer's basket. */
export async function basketFor(
  w: World,
  customerId: string,
  items: Record<string, number>,
  opts: { currency?: 'GBP' | 'EUR'; country?: 'GB' | 'IE' } = {},
) {
  const basket = await w.domain.baskets.create(customerId, opts.currency ?? 'GBP', opts.country ?? 'GB');
  for (const [productId, qty] of Object.entries(items)) {
    await w.domain.baskets.setItem(basket.id, customerId, productId, qty);
  }
  return basket.id;
}

export function checkoutReq(basketId: string, extra: Partial<{ couponCodes: string[]; deliveryMethodId: string; savedAddressId: string }> = {}) {
  return {
    basketId,
    delivery: { savedAddressId: extra.savedAddressId ?? 'addr-ann-home' },
    deliveryMethodId: extra.deliveryMethodId ?? 'standard',
    couponCodes: extra.couponCodes ?? [],
  };
}

export async function expectDomainError(p: Promise<unknown>, code: string) {
  await expect(p).rejects.toBeInstanceOf(DomainError);
  await p.catch((e: DomainError) => expect(e.code).toBe(code));
}
