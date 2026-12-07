# Architecture

## Production architecture

```mermaid
flowchart TB
  browser["Browser<br/>React app (static, on a CDN)"]
  lb["Load balancer"]
  subgraph app["Stateless app tier (scale out)"]
    api1["API instance 1<br/>NestJS on Fastify"]
    api2["API instance N"]
  end
  subgraph workers["Worker tier (scale out)"]
    w1["Worker instance 1<br/>outbox relay, processors, schedulers"]
    w2["Worker instance N"]
  end
  pg[("PostgreSQL<br/>orders, stock, coupons, baskets,<br/>notifications, outbox")]
  redis[("Redis<br/>BullMQ queues: orders, emails, maintenance")]
  pay["Payment provider<br/>(simulated)"]
  mail["Email provider<br/>(Mailpit locally)"]

  browser -->|HTTPS JSON| lb --> api1 & api2
  api1 & api2 -->|one transaction per change,<br/>writes outbox rows| pg
  api1 & api2 -->|charge| pay
  w1 & w2 -->|claim outbox rows<br/>FOR UPDATE SKIP LOCKED| pg
  w1 & w2 -->|publish jobs, jobId = outbox id;<br/>consume jobs| redis
  w1 & w2 -->|refund| pay
  w1 & w2 -->|send email| mail
```

| Component | Responsibility |
| --- | --- |
| Web app | Shop, basket, checkout, customer orders, orders admin. Loads data on page open and tab focus; counts down to expiry in the browser |
| API | Validates requests, prices baskets, places orders, takes payments, accepts refund requests. Each state change is one database transaction with guarded updates, and writes an outbox row when background work is needed. Never talks to Redis |
| Worker | Moves outbox rows to BullMQ; runs order expiry, refunds and emails; runs two schedulers (expiry sweeper every minute, coupon expiry every 5 minutes) |
| PostgreSQL | Source of truth, including the outbox |
| Redis / BullMQ | Delayed jobs (order expiry at `expiresAt`), retries with exponential backoff, job schedulers, failed-job retention |
| Payment provider | Simulated in-process; idempotent per key; no card data |
| Email provider | SMTP; Mailpit locally |

## Key flows

- **Place order.** One transaction: re-price the basket, decrement stock with `updateMany where inStock >= qty (or backorder allowed)`, deactivate single-use coupons with a guarded update, insert the order and its snapshots, write an `order.expire` outbox row with `runAt = expiresAt`, empty the basket. Any failure rolls all of it back.
- **Outbox relay.** Every second a worker claims unpublished rows with `FOR UPDATE SKIP LOCKED`, adds each to BullMQ with `jobId = outbox id` and the delay until `runAt`, and marks them published in the same transaction. A row is never lost (it is committed with the change) and never published by two workers at once; a duplicate after a crash is deduplicated by job id, and every handler is idempotent.
- **Expiry.** The delayed job fires at `expiresAt`; the sweeper catches anything a lost job missed. Expiry is a guarded update from `pending_payment`, so it cannot overwrite a payment. Payment checks `expiresAt > now` in the same guarded update, so a late payment cannot confirm an expired order; its charge is voided.
- **Payment.** The provider is called outside the transaction (no row locks held during a network call). The result is stored with the idempotency key (unique), so a repeated request returns the first result. Success redeems coupons, increments `completedOrdersCount` and writes the confirmation email to the outbox in the same commit.
- **Email.** The worker sends it; 3 attempts with exponential backoff; after the last failure the notification is marked failed and the admin can resend. Email outcomes never touch order or payment status.
- **Refund.** The API moves the order to `refund_pending` and writes a `refund.process` outbox row. The worker calls the provider, completes the refund, applies the restock rule for the reason, and queues the refund email.

## Implemented, simulated, and needed for production

| Area | Locally | Before production |
| --- | --- | --- |
| API, worker, web app | Implemented | Container images, health and readiness probes, autoscaling of API and workers separately |
| PostgreSQL | Implemented (Docker) | Managed Postgres with backups, point-in-time recovery, a read replica for the admin list, PgBouncer |
| Queue | Implemented: BullMQ on Redis (Docker) | Managed Redis with persistence (AOF) and failover; Bull Board or similar for failed jobs |
| Outbox, schedulers | Implemented | Clean-up job for old published outbox rows |
| Payments | Simulated in-process provider | Real provider with hosted card fields (no card data on our servers), webhooks with signature checks for asynchronous results, a reconciliation job |
| Email | Mailpit with failure injection | Transactional email service (for example SES or Postmark), bounce handling, templates managed outside code |
| Authentication | Simulated email-only sign-in with a signed token; open admin. Guards marked `TODO(auth)` | Identity provider (OIDC), short-lived tokens, staff SSO with roles for the admin, audit log |
| Observability | Logs with request ids | Structured logs shipped centrally, metrics (queue depth, job failures, payment outcomes), tracing, alerts on failed jobs and on outbox lag |

## Production readiness

The take-home runs locally. This section lists what would still need doing before real customers could use it, grouped by when it matters. [deployment.md](deployment.md) explains the how: images, configuration, releases, monitoring and what to do when something breaks.

### Already in place

These production concerns are handled in the code today, not just planned:

- **Several copies of every part.** The API keeps no state of its own. Workers can run in parallel: the outbox relay claims rows with `FOR UPDATE SKIP LOCKED`, and each job id is the outbox id, so every job runs once.
- **Busy moments.** Two shoppers buying the last item, or the same single-use coupon, cannot both succeed: stock and coupons change through guarded updates inside one transaction. Tests cover both cases.
- **Restarts and failures.** Background work is written to PostgreSQL in the same transaction as the change that caused it, so a crash cannot lose it. Every job can safely run twice. Unpaid orders expire even if a delayed job is lost, because a sweeper checks every minute.
- **Email problems never break orders.** Emails are retried 3 times with growing delays, then marked failed with a Resend button in the admin. Order and payment status never depend on email.
- **Paying twice.** Payment requests carry an idempotency key, so a retried request returns the first result instead of charging again. A payment that arrives after the order expired is voided.
- **Clean shutdown, health check and request ids.** `SIGTERM` handling, `GET /api/health`, and an `x-request-id` on every request and log line.

### Must have before launch

| Item | Why |
| --- | --- |
| Real customer sign-in, and staff sign-in with roles for the admin | Today anyone who knows an email can act as that customer, and the admin is open. |
| Real payment provider: hosted card fields, webhooks as the source of truth, daily reconciliation | Real money. Card data must never reach our servers. |
| Transactional email service with a verified sending domain | Confirmations must arrive and stay out of spam. |
| Guest baskets tied to a session cookie | Stops one shopper from reading another's basket. |
| Rate limits and a web application firewall | Protects sign-in, coupon codes and stock from abuse. |
| Secrets in a secret manager; TLS everywhere | No secret in an image or a file; no plain-text traffic. |
| Baseline database migration, then migrations as a release step | Safe, reviewable schema changes (see deployment.md, section 6). |
| Backups with point-in-time recovery, and one tested restore | Data loss is the one failure we cannot undo. |
| Delivery pipeline: typecheck, tests, build, image scan, staging, then production | Every release is tested the same way before customers see it. |
| Central logs, metrics and the alerts listed in deployment.md | We must hear about stuck jobs and failed emails before customers do. |

### Soon after launch

- **Tests against a real PostgreSQL and Redis** for the guarded updates, the outbox lock and the queue, plus a few browser tests of the main flow. The current tests run against an in-memory store by design.
- **A dashboard for failed jobs** (for example Bull Board), so support staff can see and retry them.
- **Clean-up jobs**: remove published outbox rows, old job records and abandoned guest baskets after an agreed period.
- **Personal data handling**: retention periods, and a way to answer data access and deletion requests.
- **An audit log** of admin actions (refunds, restock decisions, email resends).

### As the business grows

- **Scale the API and the workers separately**, based on CPU and queue depth.
- **A connection pooler** (PgBouncer) once there are more than a handful of copies.
- **A read replica** for the admin order list and reporting.
- **Separate queues or worker groups** if one kind of job (for example email) starts to crowd out the others.
- **Partition the orders table by date** at high volume.
- **More countries and currencies**: tax profiles and price lists are already per country and per currency, so this is mostly data and checking the rules.
