import type { OrderDto, PaymentRequest } from '@fena/shared';
import { DomainError } from '../errors';
import { JOB } from '../jobs';
import { toOrderDto } from '../mappers';
import type { Clock, PaymentProvider, Repos, Store } from '../ports';
import { UniqueViolationError } from '../ports';
import type { OrderService } from './order.service';

const PENDING = { status: 'pending_payment' as const, paymentStatus: ['awaiting_payment' as const, 'failed' as const] };

/**
 * Simulated payments. Only the outcome, time and the provider's reference are stored, never card data.
 *
 * The provider is called outside the database transaction (a network call must not hold row locks).
 * The order then moves with a guarded update that also requires expiresAt > now, so a payment that
 * loses the race with expiry or a cancel cannot confirm the order: its charge is voided instead.
 */
export class PaymentService {
  constructor(
    private readonly store: Store,
    private readonly clock: Clock,
    private readonly provider: PaymentProvider,
    private readonly orders: OrderService,
  ) {}

  async pay(customerId: string, orderId: string, req: PaymentRequest): Promise<OrderDto> {
    const order = await this.orders.loadOwned(customerId, orderId);

    // Idempotent replay: the same key returns the current order instead of charging again.
    const previous = await this.store.payments.findByIdempotencyKey(req.idempotencyKey);
    if (previous) {
      if (previous.orderId !== orderId) throw new DomainError('IDEMPOTENCY_CONFLICT', 'This payment key belongs to another order');
      return this.orders.getForCustomer(customerId, orderId);
    }
    if (order.status !== 'pending_payment') throw new DomainError('ORDER_NOT_PAYABLE', `Order is ${order.status}`);
    if (order.expiresAt <= this.clock.now()) throw new DomainError('ORDER_EXPIRED', 'The payment window has closed');

    const charge = await this.provider.charge({
      idempotencyKey: req.idempotencyKey,
      amountMinor: order.totalMinor,
      currency: order.currency,
      simulate: req.outcome,
    });

    let voided = false;
    try {
      await this.store.transaction(async (tx) => {
        const now = this.clock.now();
        if (!charge.succeeded) {
          await tx.payments.create({ orderId, idempotencyKey: req.idempotencyKey, outcome: 'failed', providerRef: charge.providerRef });
          await tx.orders.transition(orderId, { from: PENDING, to: { status: 'pending_payment', paymentStatus: 'failed' }, notExpiredAt: now });
          await tx.orders.addEvent(orderId, 'payment_failed', `Payment declined (${charge.declineReason ?? 'unknown reason'}); the customer can retry`);
          return;
        }
        const confirmed = await tx.orders.transition(orderId, {
          from: PENDING,
          to: { status: 'confirmed', paymentStatus: 'paid' },
          notExpiredAt: now,
        });
        if (!confirmed) {
          voided = true;
          await tx.payments.create({ orderId, idempotencyKey: req.idempotencyKey, outcome: 'voided', providerRef: charge.providerRef });
          await tx.orders.addEvent(orderId, 'payment_voided', 'Payment arrived after the order expired or was cancelled; the charge is voided');
          return;
        }
        await tx.payments.create({ orderId, idempotencyKey: req.idempotencyKey, outcome: 'succeeded', providerRef: charge.providerRef });
        await tx.coupons.transitionCouponOrders(orderId, 'held', 'redeemed');
        await tx.customers.incrementCompleted(order.customerId);
        await tx.orders.addEvent(orderId, 'payment_succeeded', 'Payment received; order confirmed');
        await queueEmail(tx, orderId, 'order_confirmation', order.email);
      });
    } catch (err) {
      // Two requests with the same key raced: the loser sees the winner's row and replays.
      if (err instanceof UniqueViolationError) return this.orders.getForCustomer(customerId, orderId);
      throw err;
    }

    if (voided) {
      await this.provider.refund({
        idempotencyKey: `void-${req.idempotencyKey}`,
        chargeRef: charge.providerRef,
        amountMinor: order.totalMinor,
        currency: order.currency,
      });
      const now = await this.store.orders.findById(orderId);
      throw new DomainError('ORDER_EXPIRED', `Order is ${now?.status}; the payment was voided`);
    }
    return this.orders.getForCustomer(customerId, orderId);
  }
}

/** Creates the notification row and its outbox job in the caller's transaction. */
export async function queueEmail(tx: Repos, orderId: string, type: 'order_confirmation' | 'refund_confirmation', to: string) {
  const n = await tx.notifications.create({ orderId, type, to });
  await tx.outbox.add(JOB.EMAIL_SEND, { notificationId: n.id });
  return n;
}
