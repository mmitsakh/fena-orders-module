import type { AdminOrderDto, AdminOrderQuery, OrderDto, OrderSummaryDto, Paginated } from '@fena/shared';
import { DomainError, notFound } from '../errors';
import { toAdminOrderDto, toOrderDto, toOrderSummary } from '../mappers';
import type { Clock, Repos, Store } from '../ports';
import type { OrderWithLines } from '../types';

const PENDING = { status: 'pending_payment' as const, paymentStatus: ['awaiting_payment' as const, 'failed' as const] };

/** Order reads plus the customer cancel and the expiry lifecycle. */
export class OrderService {
  constructor(
    private readonly store: Store,
    private readonly clock: Clock,
  ) {}

  async listForCustomer(customerId: string): Promise<OrderSummaryDto[]> {
    const { items } = await this.store.orders.list({ customerId, page: 1, pageSize: 100 });
    return items.map(toOrderSummary);
  }

  async getForCustomer(customerId: string, orderId: string): Promise<OrderDto> {
    const order = await this.loadOwned(customerId, orderId);
    return toOrderDto(order, this.clock.now(), null, 'customer');
  }

  async listForAdmin(q: AdminOrderQuery): Promise<Paginated<OrderSummaryDto>> {
    const { items, total } = await this.store.orders.list({
      status: q.status,
      email: q.email || undefined,
      page: q.page,
      pageSize: q.pageSize,
    });
    return { items: items.map(toOrderSummary), total, page: q.page, pageSize: q.pageSize };
  }

  async getForAdmin(orderId: string): Promise<AdminOrderDto> {
    const order = await this.store.orders.findById(orderId);
    if (!order) throw notFound('Order');
    const [events, notifications, payments, refund] = await Promise.all([
      this.store.orders.listEvents(orderId),
      this.store.notifications.listForOrder(orderId),
      this.store.payments.listForOrder(orderId),
      this.store.refunds.findByOrder(orderId),
    ]);
    return toAdminOrderDto(order, this.clock.now(), { events, notifications, payments, refund });
  }

  async loadOwned(customerId: string, orderId: string): Promise<OrderWithLines> {
    const order = await this.store.orders.findById(orderId);
    // TODO(auth): ownership is checked against the simulated session's customer id.
    if (!order || order.customerId !== customerId) throw notFound('Order');
    return order;
  }

  /** Customer cancels an unpaid order: stock and coupons are released. */
  async cancel(customerId: string, orderId: string): Promise<OrderDto> {
    await this.loadOwned(customerId, orderId);
    await this.store.transaction(async (tx) => {
      const ok = await tx.orders.transition(orderId, { from: PENDING, to: { status: 'cancelled', paymentStatus: 'cancelled' } });
      if (!ok) throw new DomainError('INVALID_STATE', 'Only orders awaiting payment can be cancelled');
      const order = (await tx.orders.findById(orderId))!;
      await releaseReservations(tx, order);
      await tx.orders.addEvent(orderId, 'order_cancelled', 'Cancelled by customer; stock and coupons released');
    });
    return this.getForCustomer(customerId, orderId);
  }

  /**
   * Expires an unpaid order whose expiresAt has passed. Idempotent: the guarded transition makes
   * a second call (delayed job + sweeper, or a retry) a no-op. Returns true when this call expired it.
   */
  async expire(orderId: string): Promise<boolean> {
    return this.store.transaction(async (tx) => {
      const ok = await tx.orders.transition(orderId, {
        from: PENDING,
        to: { status: 'expired', paymentStatus: 'expired' },
        expiredAt: this.clock.now(),
      });
      if (!ok) return false;
      const order = (await tx.orders.findById(orderId))!;
      await releaseReservations(tx, order);
      await tx.customers.incrementAbandoned(order.customerId);
      await tx.orders.addEvent(orderId, 'order_expired', 'Not paid in time; stock and coupons released');
      return true;
    });
  }

  /** Safety net for missed delayed jobs. */
  async sweepExpired(limit = 100): Promise<number> {
    const ids = await this.store.orders.findExpiredPendingIds(this.clock.now(), limit);
    let expired = 0;
    for (const id of ids) if (await this.expire(id)) expired++;
    return expired;
  }
}

/** Gives back reserved stock and held coupons (single-use coupons become usable again). */
export async function releaseReservations(tx: Repos, order: OrderWithLines) {
  for (const line of order.lines) await tx.catalog.incrementStock(line.productId, line.quantity);
  const released = await tx.coupons.transitionCouponOrders(order.id, 'held', 'released');
  for (const couponId of released) await tx.coupons.reactivateSingleUse(couponId);
}
