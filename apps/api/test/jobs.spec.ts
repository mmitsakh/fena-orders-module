import { JOB } from '../src/domain/jobs';
import { handleJob } from '../src/domain/job-handlers';
import { FakeQueue, makeWorld, placeOrder, runJobs } from './helpers';

const pay = (w: ReturnType<typeof makeWorld>, id: string) =>
  w.domain.payments.pay('cust-ann', id, { outcome: 'success', idempotencyKey: `key-${id}` });

describe('outbox relay', () => {
  it('every state change that needs a job writes an outbox row in the same transaction', async () => {
    const w = makeWorld();
    const order = await placeOrder(w);
    expect(w.db.outbox.map((r) => r.type)).toEqual([JOB.ORDER_EXPIRE]);
    expect(w.db.outbox[0].runAt.toISOString()).toBe(order.expiresAt);
    await pay(w, order.id);
    expect(w.db.outbox.map((r) => r.type)).toEqual([JOB.ORDER_EXPIRE, JOB.EMAIL_SEND]);
  });

  it('a rolled-back transaction leaves no outbox row', async () => {
    const w = makeWorld();
    w.db.failNextCommit = true;
    await expect(placeOrder(w)).rejects.toThrow('simulated commit failure');
    expect(w.db.outbox).toHaveLength(0);
    expect(w.db.products.get('sofa')!.inStock).toBe(10);
  });

  it('publishes each row once, with the delay until runAt, even when two relays run together', async () => {
    const w = makeWorld();
    await placeOrder(w);
    const q = new FakeQueue();
    const [a, b] = await Promise.all([w.domain.maintenance.relayOutbox(q), w.domain.maintenance.relayOutbox(q)]);
    expect(a + b).toBe(1);
    expect(q.jobs).toHaveLength(1);
    expect(q.jobs[0]).toMatchObject({ type: JOB.ORDER_EXPIRE, delayMs: 10 * 60_000 });
    expect(await w.domain.maintenance.relayOutbox(q)).toBe(0);
  });

  it('a failed publish leaves the row unpublished for the next run', async () => {
    const w = makeWorld();
    await placeOrder(w);
    const broken = { publish: async () => Promise.reject(new Error('redis down')) };
    await expect(w.domain.maintenance.relayOutbox(broken)).rejects.toThrow('redis down');
    expect(w.db.outbox[0].publishedAt).toBeNull();
    const q = new FakeQueue();
    expect(await w.domain.maintenance.relayOutbox(q)).toBe(1);
  });
});

describe('expiry jobs', () => {
  it('the delayed job expires an unpaid order; a redelivered job does nothing', async () => {
    const w = makeWorld();
    const order = await placeOrder(w);
    w.clock.advanceMinutes(10);
    const q = new FakeQueue();
    await w.domain.maintenance.relayOutbox(q);
    const [job] = q.take(JOB.ORDER_EXPIRE);
    expect(await handleJob(w.domain, job.type, job.payload)).toBe(true);
    expect(await handleJob(w.domain, job.type, job.payload)).toBe(false);
    expect((await w.store.orders.findById(order.id))!.paymentStatus).toBe('expired');
    expect(w.db.customers.get('cust-ann')!.abandonedOrdersCount).toBe(1);
  });

  it('the expiry job leaves a paid order alone', async () => {
    const w = makeWorld();
    const order = await placeOrder(w);
    await pay(w, order.id);
    w.clock.advanceMinutes(11);
    expect(await handleJob(w.domain, JOB.ORDER_EXPIRE, { orderId: order.id })).toBe(false);
    expect((await w.store.orders.findById(order.id))!.status).toBe('confirmed');
  });

  it('the coupon job flags coupons past their end date', async () => {
    const w = makeWorld();
    const before = [...w.db.coupons.values()].filter((c) => c.expired).length;
    w.clock.advanceMinutes(60 * 24 * 365);
    const n = (await handleJob(w.domain, JOB.COUPONS_EXPIRE, {})) as number;
    expect(n).toBeGreaterThan(0);
    expect([...w.db.coupons.values()].filter((c) => c.expired).length).toBe(before + n);
  });
});

describe('confirmation emails', () => {
  async function paidOrder() {
    const w = makeWorld();
    const order = await placeOrder(w);
    await pay(w, order.id);
    const q = new FakeQueue();
    await w.domain.maintenance.relayOutbox(q);
    const [job] = q.take(JOB.EMAIL_SEND);
    return { w, order, job };
  }

  it('a failed send leaves the order confirmed and is retried until it succeeds', async () => {
    const { w, order, job } = await paidOrder();
    w.mailer.failuresLeft = 2;
    await expect(handleJob(w.domain, job.type, job.payload)).rejects.toThrow();
    await expect(handleJob(w.domain, job.type, job.payload)).rejects.toThrow();
    expect((await w.store.orders.findById(order.id))!.status).toBe('confirmed');
    expect(await handleJob(w.domain, job.type, job.payload)).toBe('sent');
    const [n] = await w.store.notifications.listForOrder(order.id);
    expect(n).toMatchObject({ status: 'sent', attempts: 3, lastError: null });
  });

  it('after 3 failed attempts the email is marked failed, and Resend queues it again', async () => {
    const { w, order, job } = await paidOrder();
    w.mailer.failuresLeft = 3;
    for (let i = 0; i < 3; i++) await expect(handleJob(w.domain, job.type, job.payload)).rejects.toThrow();
    const [failed] = await w.store.notifications.listForOrder(order.id);
    expect(failed).toMatchObject({ status: 'failed', attempts: 3 });
    expect((await w.store.orders.findById(order.id))!.paymentStatus).toBe('paid');

    await w.domain.notifications.resend(order.id, failed.id);
    const q = new FakeQueue();
    const results = await runJobs(w, q, JOB.EMAIL_SEND);
    expect(results).toEqual(['sent']);
    expect(w.mailer.sent).toHaveLength(1);
  });

  it('a redelivered job after success sends nothing more', async () => {
    const { w, job } = await paidOrder();
    expect(await handleJob(w.domain, job.type, job.payload)).toBe('sent');
    expect(await handleJob(w.domain, job.type, job.payload)).toBe('skipped');
    expect(w.mailer.sent).toHaveLength(1);
  });
});
