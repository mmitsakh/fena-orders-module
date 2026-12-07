import { JOB } from './jobs';
import type { Domain } from './domain';

/**
 * Maps a queued job to the domain. Kept free of BullMQ so the tests drive it directly.
 * Every handler is idempotent: jobs are delivered at least once.
 */
export async function handleJob(domain: Domain, type: string, payload: Record<string, unknown>): Promise<unknown> {
  switch (type) {
    case JOB.ORDER_EXPIRE:
      return domain.orders.expire(String(payload.orderId));
    case JOB.REFUND_PROCESS:
      return domain.refunds.process(String(payload.orderId));
    case JOB.EMAIL_SEND:
      return domain.notifications.deliver(String(payload.notificationId));
    case JOB.ORDERS_SWEEP:
      return domain.orders.sweepExpired();
    case JOB.COUPONS_EXPIRE:
      return domain.maintenance.expireCoupons();
    default:
      throw new Error(`Unknown job type ${type}`);
  }
}
