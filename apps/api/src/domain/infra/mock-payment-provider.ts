import { randomUUID } from 'node:crypto';
import type { ChargeRequest, PaymentProvider } from '../ports';

/**
 * Simulated payment provider. The shopper picks the outcome; nothing is sent anywhere and no card
 * data is ever accepted. Like a real provider, it is idempotent per key: retrying a charge or refund
 * with the same key returns the first result instead of charging twice.
 */
export class MockPaymentProvider implements PaymentProvider {
  private readonly charges = new Map<string, { succeeded: boolean; providerRef: string; declineReason?: string }>();
  private readonly refunds = new Map<string, { providerRef: string }>();

  constructor(private readonly latencyMs = 0) {}

  async charge(req: ChargeRequest) {
    await this.delay();
    const known = this.charges.get(req.idempotencyKey);
    if (known) return known;
    const result =
      req.simulate === 'success'
        ? { succeeded: true, providerRef: `sim_ch_${randomUUID()}` }
        : { succeeded: false, providerRef: `sim_ch_${randomUUID()}`, declineReason: 'Simulated decline' };
    this.charges.set(req.idempotencyKey, result);
    return result;
  }

  async refund(req: { idempotencyKey: string; chargeRef: string; amountMinor: number }) {
    await this.delay();
    const known = this.refunds.get(req.idempotencyKey);
    if (known) return known;
    const result = { providerRef: `sim_re_${randomUUID()}` };
    this.refunds.set(req.idempotencyKey, result);
    return result;
  }

  private delay() {
    return this.latencyMs > 0 ? new Promise((r) => setTimeout(r, this.latencyMs)) : Promise.resolve();
  }
}
