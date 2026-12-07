import { JOB } from '../src/domain/jobs';
import { expectDomainError, FakeQueue, makeWorld, placeOrder, runJobs } from './helpers';

async function paidOrder(items: Record<string, number> = { sofa: 2 }) {
  const w = makeWorld();
  const order = await placeOrder(w, items);
  await w.domain.payments.pay('cust-ann', order.id, { outcome: 'success', idempotencyKey: `key-${order.id}` });
  return { w, order, q: new FakeQueue() };
}

describe('refunds', () => {
  it('only a paid order can be refunded, and only once', async () => {
    const w = makeWorld();
    const unpaid = await placeOrder(w);
    await expectDomainError(w.domain.refunds.request(unpaid.id, { reason: 'customer_return' }, 'customer'), 'INVALID_STATE');

    const { w: w2, order } = await paidOrder();
    await w2.domain.refunds.request(order.id, { reason: 'customer_return' }, 'customer');
    await expectDomainError(w2.domain.refunds.request(order.id, { reason: 'customer_return' }, 'admin'), 'INVALID_STATE');
    expect((await w2.store.orders.findById(order.id))!.paymentStatus).toBe('refund_pending');
  });

  it('a customer return is refunded in the background, restocked, and confirmed by email', async () => {
    const { w, order, q } = await paidOrder();
    expect(w.db.products.get('sofa')!.inStock).toBe(8);
    await w.domain.refunds.request(order.id, { reason: 'customer_return' }, 'customer');
    expect(await runJobs(w, q, JOB.REFUND_PROCESS)).toEqual([true]);
    const after = (await w.store.orders.findById(order.id))!;
    expect(after).toMatchObject({ status: 'refunded', paymentStatus: 'refunded' });
    expect(w.db.products.get('sofa')!.inStock).toBe(10);
    expect((await w.store.refunds.findByOrder(order.id))!.restockStatus).toBe('restocked');
    await runJobs(w, q, JOB.EMAIL_SEND);
    expect(w.mailer.sent.map((m) => m.subject)).toEqual([expect.stringMatching(/confirmed$/), expect.stringMatching(/refunded$/)]);
  });

  it('a faulty item is written off, not restocked', async () => {
    const { w, order, q } = await paidOrder();
    await w.domain.refunds.request(order.id, { reason: 'faulty_item' }, 'admin');
    await runJobs(w, q, JOB.REFUND_PROCESS);
    expect(w.db.products.get('sofa')!.inStock).toBe(8);
    expect((await w.store.refunds.findByOrder(order.id))!.restockStatus).toBe('written_off');
  });

  it('reason "other" waits for an admin restock decision, which can be made once', async () => {
    const { w, order, q } = await paidOrder();
    await w.domain.refunds.request(order.id, { reason: 'other', note: 'box damaged' }, 'admin');
    await expectDomainError(w.domain.refunds.decideRestock(order.id, 'restocked'), 'INVALID_STATE');
    await runJobs(w, q, JOB.REFUND_PROCESS);
    const admin = await w.domain.orders.getForAdmin(order.id);
    expect(admin.allowedActions).toContain('restock');
    await w.domain.refunds.decideRestock(order.id, 'restocked');
    expect(w.db.products.get('sofa')!.inStock).toBe(10);
    await expectDomainError(w.domain.refunds.decideRestock(order.id, 'written_off'), 'INVALID_STATE');
  });

  it('a redelivered refund job does not refund or restock twice', async () => {
    const { w, order, q } = await paidOrder();
    await w.domain.refunds.request(order.id, { reason: 'not_shipped' }, 'customer');
    await w.domain.maintenance.relayOutbox(q);
    const [job] = q.take(JOB.REFUND_PROCESS);
    expect(await w.domain.refunds.process(String(job.payload.orderId))).toBe(true);
    expect(await w.domain.refunds.process(String(job.payload.orderId))).toBe(false);
    expect(w.db.products.get('sofa')!.inStock).toBe(10);
  });

  it('a used single-use coupon is not given back by a refund', async () => {
    const w = makeWorld();
    const order = await placeOrder(w, { phones: 1 }, { couponCodes: ['TECH15'] });
    await w.domain.payments.pay('cust-ann', order.id, { outcome: 'success', idempotencyKey: 'key-coupon-1' });
    await w.domain.refunds.request(order.id, { reason: 'customer_return' }, 'customer');
    await runJobs(w, new FakeQueue(), JOB.REFUND_PROCESS);
    const tech = [...w.db.coupons.values()].find((c) => c.code === 'TECH15')!;
    expect(tech.isActive).toBe(false);
  });
});
