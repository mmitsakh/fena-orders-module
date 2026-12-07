import { JOB } from '../src/domain/jobs';
import { expectDomainError, FakeQueue, makeWorld, placeOrder, runJobs } from './helpers';

const key = (n: number) => `test-key-${n}-xxxx`;

describe('payments', () => {
  it('a failed attempt keeps the order payable, then a successful one confirms it', async () => {
    const w = makeWorld();
    const order = await placeOrder(w);
    const failed = await w.domain.payments.pay('cust-ann', order.id, { outcome: 'failure', idempotencyKey: key(1) });
    expect(failed).toMatchObject({ status: 'pending_payment', paymentStatus: 'failed' });
    expect(failed.allowedActions).toContain('pay');

    const paid = await w.domain.payments.pay('cust-ann', order.id, { outcome: 'success', idempotencyKey: key(2) });
    expect(paid).toMatchObject({ status: 'confirmed', paymentStatus: 'paid' });
    expect(w.db.customers.get('cust-ann')!.completedOrdersCount).toBe(1);
    const attempts = await w.store.payments.listForOrder(order.id);
    expect(attempts.map((a) => a.outcome)).toEqual(['failed', 'succeeded']);
  });

  it('stores no sensitive payment data', async () => {
    const w = makeWorld();
    const order = await placeOrder(w);
    await w.domain.payments.pay('cust-ann', order.id, { outcome: 'success', idempotencyKey: key(1) });
    const [attempt] = await w.store.payments.listForOrder(order.id);
    expect(Object.keys(attempt).sort()).toEqual(['createdAt', 'id', 'idempotencyKey', 'orderId', 'outcome', 'providerRef']);
  });

  it('the same idempotency key pays once, even when sent twice at the same time', async () => {
    const w = makeWorld();
    const order = await placeOrder(w);
    const req = { outcome: 'success' as const, idempotencyKey: key(7) };
    const [a, b] = await Promise.all([w.domain.payments.pay('cust-ann', order.id, req), w.domain.payments.pay('cust-ann', order.id, req)]);
    expect(a.status).toBe('confirmed');
    expect(b.status).toBe('confirmed');
    expect(await w.store.payments.listForOrder(order.id)).toHaveLength(1);
    expect(w.db.customers.get('cust-ann')!.completedOrdersCount).toBe(1);
  });

  it('a key from another order is refused', async () => {
    const w = makeWorld();
    const first = await placeOrder(w);
    await w.domain.payments.pay('cust-ann', first.id, { outcome: 'failure', idempotencyKey: key(1) });
    const second = await placeOrder(w, { candle: 1 });
    await expectDomainError(w.domain.payments.pay('cust-ann', second.id, { outcome: 'success', idempotencyKey: key(1) }), 'IDEMPOTENCY_CONFLICT');
  });

  it('refuses payment after expiresAt even before the expiry job has run', async () => {
    const w = makeWorld();
    const order = await placeOrder(w);
    w.clock.advanceMinutes(10);
    await expectDomainError(w.domain.payments.pay('cust-ann', order.id, { outcome: 'success', idempotencyKey: key(1) }), 'ORDER_EXPIRED');
  });

  it('cannot pay a paid, cancelled or another customer’s order', async () => {
    const w = makeWorld();
    const order = await placeOrder(w);
    await expectDomainError(w.domain.payments.pay('cust-ben', order.id, { outcome: 'success', idempotencyKey: key(1) }), 'NOT_FOUND');
    await w.domain.payments.pay('cust-ann', order.id, { outcome: 'success', idempotencyKey: key(2) });
    await expectDomainError(w.domain.payments.pay('cust-ann', order.id, { outcome: 'success', idempotencyKey: key(3) }), 'ORDER_NOT_PAYABLE');
    const other = await placeOrder(w, { candle: 1 });
    await w.domain.orders.cancel('cust-ann', other.id);
    await expectDomainError(w.domain.payments.pay('cust-ann', other.id, { outcome: 'success', idempotencyKey: key(4) }), 'ORDER_NOT_PAYABLE');
  });

  it('payment racing expiry ends in exactly one final state; a late charge is voided', async () => {
    const w = makeWorld();
    const order = await placeOrder(w);
    w.clock.advanceMinutes(9.99);
    // Charge is accepted by the provider, then the clock passes expiresAt before the order update.
    const original = w.provider.charge.bind(w.provider);
    w.provider.charge = async (req) => {
      const r = await original(req);
      w.clock.advanceMinutes(0.02);
      await w.domain.orders.expire(order.id);
      return r;
    };
    await expectDomainError(w.domain.payments.pay('cust-ann', order.id, { outcome: 'success', idempotencyKey: key(1) }), 'ORDER_EXPIRED');
    const after = (await w.store.orders.findById(order.id))!;
    expect(after.status).toBe('expired');
    expect((await w.store.payments.listForOrder(order.id)).map((p) => p.outcome)).toEqual(['voided']);
    expect(w.db.customers.get('cust-ann')!.completedOrdersCount).toBe(0);
    expect(w.db.products.get('sofa')!.inStock).toBe(10);
  });

  it('payment success redeems held coupons and queues exactly one confirmation email', async () => {
    const w = makeWorld();
    const order = await placeOrder(w, { phones: 1 }, { couponCodes: ['TECH15'] });
    const paid = await w.domain.payments.pay('cust-ann', order.id, { outcome: 'success', idempotencyKey: key(1) });
    expect(paid.coupons[0]).toMatchObject({ code: 'TECH15', status: 'redeemed' });
    const q = new FakeQueue();
    await runJobs(w, q, JOB.EMAIL_SEND);
    expect(w.mailer.sent).toHaveLength(1);
    expect(w.mailer.sent[0].subject).toMatch(/^Order FEN-\d{6} confirmed$/);
    expect(w.mailer.sent[0].text).toContain('TECH15');
  });
});
