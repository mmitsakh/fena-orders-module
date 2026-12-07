import fixture from './fixtures/store.json';
import { Domain } from '../src/domain/domain';
import { InMemoryDb, InMemoryStore } from '../src/domain/infra/in-memory-store';
import type { DomainConfig } from '../src/domain/config';
import type { CouponRec } from '../src/domain/types';
import { DomainError } from '../src/domain/errors';
import { RecordingMailer } from '../src/domain/infra/mailers';
import { MockPaymentProvider } from '../src/domain/infra/mock-payment-provider';
import { handleJob } from '../src/domain/job-handlers';
import type { JobPublisher } from '../src/domain/ports';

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
  smtpHost: 'localhost',
  smtpPort: 1025,
  mailFrom: 'Test <test@example.com>',
  emailFailureMode: 'none',
  emailFailCount: 0,
  paymentLatencyMs: 0,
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
  const mailer = new RecordingMailer();
  const provider = new MockPaymentProvider();
  const domain = new Domain({ store, clock, config: testConfig, paymentProvider: provider, mailer });
  return { clock, db, store, domain, mailer, provider };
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

/** In-memory stand-in for BullMQ: records published jobs; run them on demand. */
export class FakeQueue implements JobPublisher {
  jobs: { id: string; type: string; payload: Record<string, unknown>; delayMs: number }[] = [];
  async publish(job: { id: string; type: string; payload: Record<string, unknown>; delayMs: number }) {
    if (this.jobs.some((j) => j.id === job.id)) return; // jobId dedupe, like BullMQ
    this.jobs.push(job);
  }
  take(type: string) {
    const picked = this.jobs.filter((j) => j.type === type);
    this.jobs = this.jobs.filter((j) => j.type !== type);
    return picked;
  }
}

/** Relays the outbox and runs every queued job of the given type once (no retries). */
export async function runJobs(w: World, queue: FakeQueue, type: string) {
  await w.domain.maintenance.relayOutbox(queue);
  const results: unknown[] = [];
  for (const j of queue.take(type)) results.push(await handleJob(w.domain, j.type, j.payload).catch((e) => e));
  return results;
}

/** Places an order for Ann (GB, GBP) and returns its id. */
export async function placeOrder(w: World, items: Record<string, number> = { sofa: 1 }, extra: Parameters<typeof checkoutReq>[1] = {}) {
  const basketId = await basketFor(w, 'cust-ann', items);
  const order = await w.domain.checkout.placeOrder('cust-ann', checkoutReq(basketId, extra));
  return order;
}
