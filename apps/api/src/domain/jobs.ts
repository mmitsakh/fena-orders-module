/** Outbox event / BullMQ job types. */
export const JOB = {
  ORDER_EXPIRE: 'order.expire',
  REFUND_PROCESS: 'refund.process',
  EMAIL_SEND: 'email.send',
  /** Recurring (job schedulers), not written to the outbox. */
  ORDERS_SWEEP: 'orders.sweep',
  COUPONS_EXPIRE: 'coupons.expire',
} as const;
export type JobType = (typeof JOB)[keyof typeof JOB];

export const QUEUE = {
  ORDERS: 'orders',
  EMAILS: 'emails',
  MAINTENANCE: 'maintenance',
} as const;

export function queueForJob(type: string): string {
  if (type === JOB.EMAIL_SEND) return QUEUE.EMAILS;
  if (type === JOB.ORDERS_SWEEP || type === JOB.COUPONS_EXPIRE) return QUEUE.MAINTENANCE;
  return QUEUE.ORDERS;
}
