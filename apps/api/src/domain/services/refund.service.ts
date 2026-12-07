import type { RefundRequest, RestockStatus } from '@fena/shared';
import { DomainError, notFound } from '../errors';
import { JOB } from '../jobs';
import type { Clock, PaymentProvider, Store } from '../ports';
import { UniqueViolationError } from '../ports';
import type { RefundReason } from '@fena/shared';
import { queueEmail } from './payment.service';

/**
 * Restock rule per refund reason. "other" waits for a manual decision in the admin
 * (placeholder for an inspection / returns workflow).
 */
export function restockFor(reason: RefundReason): RestockStatus {
  switch (reason) {
    case 'customer_return':
    case 'not_shipped':
      return 'restocked';
    case 'faulty_item':
      return 'written_off';
    default:
      return 'pending_inspection';
  }
}

/** Full refunds only. Requested synchronously, processed by the worker. */
export class RefundService {
  constructor(
    private readonly store: Store,
    private readonly clock: Clock,
    private readonly provider: PaymentProvider,
  ) {}

  /** Moves a paid order to refund_pending and queues the refund job. At most one refund per order. */
  async request(orderId: string, req: RefundRequest, requestedBy: 'customer' | 'admin'): Promise<void> {
    try {
      await this.store.transaction(async (tx) => {
        const ok = await tx.orders.transition(orderId, {
          from: { status: 'confirmed', paymentStatus: ['paid'] },
          to: { status: 'confirmed', paymentStatus: 'refund_pending' },
        });
        if (!ok) throw new DomainError('INVALID_STATE', 'Only paid orders can be refunded');
        await tx.refunds.create({ orderId, reason: req.reason, note: req.note ?? null, restockStatus: 'pending_inspection' });
        await tx.orders.addEvent(orderId, 'refund_requested', `Full refund requested by ${requestedBy} (${req.reason})`);
        await tx.outbox.add(JOB.REFUND_PROCESS, { orderId });
      });
    } catch (err) {
      if (err instanceof UniqueViolationError) throw new DomainError('INVALID_STATE', 'This order already has a refund');
      throw err;
    }
  }

  /** Worker job. Idempotent: a refund already completed is left alone. */
  async process(orderId: string): Promise<boolean> {
    const order = await this.store.orders.findById(orderId);
    const refund = await this.store.refunds.findByOrder(orderId);
    if (!order || !refund) throw notFound('Refund');
    if (refund.completedAt || order.paymentStatus !== 'refund_pending') return false;

    const payments = await this.store.payments.listForOrder(orderId);
    const charge = payments.find((p) => p.outcome === 'succeeded');
    if (!charge) throw new DomainError('INVALID_STATE', 'No successful payment to refund');
    const result = await this.provider.refund({
      idempotencyKey: `refund-${orderId}`,
      chargeRef: charge.providerRef,
      amountMinor: order.totalMinor,
      currency: order.currency,
    });

    return this.store.transaction(async (tx) => {
      const ok = await tx.orders.transition(orderId, {
        from: { status: 'confirmed', paymentStatus: ['refund_pending'] },
        to: { status: 'refunded', paymentStatus: 'refunded' },
      });
      if (!ok) return false;
      const restock = restockFor(refund.reason);
      if (restock === 'restocked') for (const l of order.lines) await tx.catalog.incrementStock(l.productId, l.quantity);
      await tx.refunds.complete(orderId, result.providerRef, this.clock.now(), restock);
      await tx.orders.addEvent(
        orderId,
        'refund_completed',
        `Refunded in full (${result.providerRef}); stock ${restock === 'restocked' ? 'returned' : restock === 'written_off' ? 'written off' : 'awaiting inspection'}`,
      );
      await queueEmail(tx, orderId, 'refund_confirmation', order.email);
      return true;
    });
  }

  /** Admin decision for refunds waiting on inspection (reason "other"). */
  async decideRestock(orderId: string, decision: 'restocked' | 'written_off'): Promise<void> {
    await this.store.transaction(async (tx) => {
      const order = await tx.orders.findById(orderId);
      if (!order) throw notFound('Order');
      if (order.status !== 'refunded') throw new DomainError('INVALID_STATE', 'The refund has not completed yet');
      const ok = await tx.refunds.transitionRestock(orderId, 'pending_inspection', decision);
      if (!ok) throw new DomainError('INVALID_STATE', 'Restock was already decided');
      if (decision === 'restocked') for (const l of order.lines) await tx.catalog.incrementStock(l.productId, l.quantity);
      await tx.orders.addEvent(orderId, 'restock_decided', decision === 'restocked' ? 'Items inspected and returned to stock' : 'Items written off');
    });
  }
}
