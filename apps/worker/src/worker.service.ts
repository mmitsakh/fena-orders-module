import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { Job, Queue, Worker } from 'bullmq';
import { Domain, handleJob, JOB, JobPublisher, QUEUE, queueForJob } from '@fena/api';

const MINUTE = 60_000;

/**
 * One worker process runs:
 *  - the outbox relay (every second): committed outbox rows -> BullMQ, jobId = outbox id;
 *  - BullMQ processors for the orders, emails and maintenance queues;
 *  - job schedulers: expiry sweeper every minute, coupon expiry every 5 minutes.
 * Any number of worker instances can run: rows are claimed with SKIP LOCKED, BullMQ hands each job
 * to one worker, and job schedulers are keyed so they exist once however many instances start.
 */
@Injectable()
export class WorkerService implements OnApplicationBootstrap, OnApplicationShutdown, JobPublisher {
  private readonly log = new Logger('Worker');
  private readonly connection = { url: process.env.REDIS_URL ?? 'redis://localhost:6379', maxRetriesPerRequest: null };
  private readonly queues = new Map<string, Queue>();
  private readonly workers: Worker[] = [];
  private relayTimer?: NodeJS.Timeout;
  private relaying = false;

  constructor(private readonly domain: Domain) {}

  async onApplicationBootstrap() {
    const cfg = this.domain.deps.config;
    for (const name of Object.values(QUEUE)) {
      this.queues.set(
        name,
        new Queue(name, {
          connection: this.connection,
          defaultJobOptions:
            name === QUEUE.EMAILS
              ? // Email: 3 attempts in total, exponential backoff (30 s, 60 s by default).
                { attempts: cfg.emailMaxAttempts, backoff: { type: 'exponential', delay: cfg.emailBackoffMs }, removeOnComplete: 1000, removeOnFail: 5000 }
              : { attempts: 5, backoff: { type: 'exponential', delay: 5_000 }, removeOnComplete: 1000, removeOnFail: 5000 },
        }),
      );
      const worker = new Worker(name, (job: Job) => this.process(job), {
        connection: this.connection,
        concurrency: name === QUEUE.EMAILS ? 10 : 5,
      });
      worker.on('failed', (job, err) =>
        this.log.warn(`${name}/${job?.name} ${job?.id} attempt ${job?.attemptsMade}/${job?.opts.attempts} failed: ${err.message}`),
      );
      worker.on('error', (err) => this.log.error(`${name} worker error: ${err.message}`));
      this.workers.push(worker);
    }

    const maintenance = this.queues.get(QUEUE.MAINTENANCE)!;
    await maintenance.upsertJobScheduler('orders-sweep', { every: MINUTE }, { name: JOB.ORDERS_SWEEP });
    await maintenance.upsertJobScheduler('coupons-expire', { every: 5 * MINUTE }, { name: JOB.COUPONS_EXPIRE });

    this.relayTimer = setInterval(() => void this.relay(), 1_000);
    this.log.log(`Processing queues ${[...this.queues.keys()].join(', ')}; outbox relay every 1s`);
  }

  /** JobPublisher used by the outbox relay. */
  async publish(job: { id: string; type: string; payload: Record<string, unknown>; delayMs: number }) {
    const queue = this.queues.get(queueForJob(job.type))!;
    await queue.add(job.type, job.payload, { jobId: job.id, delay: job.delayMs });
  }

  private async relay() {
    if (this.relaying) return;
    this.relaying = true;
    try {
      const n = await this.domain.maintenance.relayOutbox(this);
      if (n) this.log.debug(`Relayed ${n} outbox event(s)`);
    } catch (err) {
      this.log.error(`Outbox relay failed: ${(err as Error).message}`);
    } finally {
      this.relaying = false;
    }
  }

  private async process(job: Job) {
    const result = await handleJob(this.domain, job.name, job.data ?? {});
    this.log.log(`${job.queueName}/${job.name} ${job.id} -> ${JSON.stringify(result)}`);
    return result;
  }

  async onApplicationShutdown() {
    if (this.relayTimer) clearInterval(this.relayTimer);
    await Promise.all(this.workers.map((w) => w.close()));
    await Promise.all([...this.queues.values()].map((q) => q.close()));
  }
}
