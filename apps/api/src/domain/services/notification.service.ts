import { DomainError, notFound } from '../errors';
import { JOB } from '../jobs';
import type { Clock, Mailer, Store } from '../ports';
import { orderConfirmationEmail, refundConfirmationEmail } from './email-templates';

/**
 * Email delivery, run by the worker. Retries belong to the queue (3 attempts, exponential backoff);
 * this service records each attempt and marks the notification failed after the last one.
 * Nothing here ever changes the order or payment status.
 */
export class NotificationService {
  constructor(
    private readonly store: Store,
    private readonly clock: Clock,
    private readonly mailer: Mailer,
    private readonly maxAttempts: number,
  ) {}

  /** Returns 'sent' | 'skipped'; throws to ask the queue for a retry. */
  async deliver(notificationId: string): Promise<'sent' | 'skipped'> {
    const n = await this.store.notifications.findById(notificationId);
    if (!n) throw notFound('Notification');
    if (n.status !== 'pending') return 'skipped'; // already sent, or given up: redelivered job does nothing
    const order = await this.store.orders.findById(n.orderId);
    if (!order) throw notFound('Order');
    const refund = n.type === 'refund_confirmation' ? await this.store.refunds.findByOrder(n.orderId) : null;
    const message = n.type === 'order_confirmation' ? orderConfirmationEmail(order) : refundConfirmationEmail(order, refund!);

    const attempts = n.attempts + 1;
    try {
      await this.mailer.send({ ...message, to: n.to });
    } catch (err) {
      const lastError = err instanceof Error ? err.message : String(err);
      const final = attempts >= this.maxAttempts;
      await this.store.notifications.update(n.id, { attempts, lastError, ...(final ? { status: 'failed' as const } : {}) });
      if (final) {
        await this.store.orders.addEvent(n.orderId, 'email_failed', `${n.type} email failed after ${attempts} attempts: ${lastError}`);
      }
      throw err;
    }
    await this.store.notifications.update(n.id, { attempts, lastError: null, status: 'sent', sentAt: this.clock.now() });
    await this.store.orders.addEvent(n.orderId, 'email_sent', `${n.type} email sent to ${n.to}`);
    return 'sent';
  }

  /** Admin "Resend" for a failed email: back to pending with a fresh attempt budget, queued again. */
  async resend(orderId: string, notificationId: string): Promise<void> {
    await this.store.transaction(async (tx) => {
      const n = await tx.notifications.findById(notificationId);
      if (!n || n.orderId !== orderId) throw notFound('Notification');
      const ok = await tx.notifications.transition(n.id, 'failed', 'pending');
      if (!ok) throw new DomainError('INVALID_STATE', 'Only failed emails can be resent');
      await tx.notifications.update(n.id, { attempts: 0, lastError: null });
      await tx.outbox.add(JOB.EMAIL_SEND, { notificationId: n.id });
      await tx.orders.addEvent(orderId, 'email_resend', `${n.type} email queued again`);
    });
  }
}
