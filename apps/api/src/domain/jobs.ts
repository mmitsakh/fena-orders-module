/** Outbox event / BullMQ job types. */
export const JOB = {
  ORDER_EXPIRE: 'order.expire',
  REFUND_PROCESS: 'refund.process',
  EMAIL_SEND: 'email.send',
} as const;
export type JobType = (typeof JOB)[keyof typeof JOB];

export const QUEUE = {
  ORDERS: 'orders',
  EMAILS: 'emails',
  MAINTENANCE: 'maintenance',
} as const;

export function queueForJob(type: string): string {
  return type === JOB.EMAIL_SEND ? QUEUE.EMAILS : QUEUE.ORDERS;
}
