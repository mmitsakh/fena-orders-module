import type { Clock, JobPublisher, Store } from '../ports';

/** Recurring jobs and the outbox relay. */
export class MaintenanceService {
  constructor(
    private readonly store: Store,
    private readonly clock: Clock,
  ) {}

  /** Sets the expired flag on coupons past their end date. Checkout checks dates itself. */
  expireCoupons(): Promise<number> {
    return this.store.coupons.markExpired(this.clock.now());
  }

  /**
   * Moves committed outbox rows to the queue. Rows are locked with FOR UPDATE SKIP LOCKED, so several
   * worker instances never publish the same row at once. The job id is the outbox id, so a row
   * published twice (crash between publish and commit) is deduplicated by the queue, and handlers are
   * idempotent anyway.
   */
  async relayOutbox(publisher: JobPublisher, batchSize = 100): Promise<number> {
    return this.store.transaction(async (tx) => {
      const rows = await tx.outbox.claimUnpublished(batchSize);
      const now = this.clock.now().getTime();
      for (const r of rows) {
        await publisher.publish({ id: r.id, type: r.type, payload: r.payload, delayMs: Math.max(0, r.runAt.getTime() - now) });
      }
      await tx.outbox.markPublished(
        rows.map((r) => r.id),
        this.clock.now(),
      );
      return rows.length;
    });
  }
}
