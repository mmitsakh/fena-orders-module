# Deploying to production

This guide explains how the Orders module would be taken from "runs on a laptop" to "serves real customers". The take-home only runs locally, so nothing here has been deployed. It is a plan written so that someone new to the project could follow it, and so that a reviewer can see what is ready and what still needs work.

It complements [architecture.md](architecture.md), which has the production diagram and the list of what is implemented, simulated or missing.

## In short

- Three things run: the **API**, the **worker**, and the **web app** (static files). Plus managed **PostgreSQL**, **Redis** and an **email service**.
- The API and the worker are stateless and can run as many copies as needed. Everything that matters lives in PostgreSQL.
- Before real customers use it, four simulated parts must be replaced: **sign-in, payments, email and guest-basket access**.
- Releases follow one order every time: **database change first, then the API and worker, then the web app**, with a staging run before production.

## 1. Before the first release

The take-home simulates some parts on purpose. They work for a demo but are not safe with real customers or real money.

| What | Today | What production needs | Why it matters |
| --- | --- | --- | --- |
| Customer sign-in | Email only, no password. A signed token proves only that our API issued it. | A real identity provider (passwords or passkeys, or an OIDC provider). Short-lived access tokens with refresh. | Anyone who knows a customer's email could act as them. |
| Orders admin | Open to anyone (`TODO(auth)` in `apps/api/src/http/auth.guard.ts`). | Staff sign-in through company SSO, an `orders:admin` role, and an audit log of every admin action. | Refunds and restock decisions move money and stock. |
| Payments | `MockPaymentProvider`: the shopper picks success or failure. | A real provider adapter behind the existing `PaymentProvider` interface. Card details are entered on the provider's hosted fields or page, never on our servers. The provider's webhook confirms the payment, and a daily job reconciles our records with theirs. | Real money, and card data must never touch our systems. |
| Email | SMTP to Mailpit, with optional injected failures. | A transactional email service (for example Amazon SES or Postmark) with a verified sending domain (SPF, DKIM, DMARC). Bounces and complaints handled. `EMAIL_FAILURE_MODE=none`. | Confirmation emails must arrive and must not land in spam. |
| Guest baskets | Reachable by anyone who has the basket id (`TODO(auth)` in `basket.service.ts`). | Bind the guest basket to an HTTP-only session cookie. | Stops one shopper from reading or changing another's basket. |
| Abuse protection | None. | Rate limits on sign-in, checkout and payment, and a web application firewall in front of the API. | Protects against credential stuffing, coupon guessing and stock-holding bots. |

## 2. What runs in production

| Part | What it does | How many | Starting size (estimate) |
| --- | --- | --- | --- |
| **API** (`apps/api`) | Answers the web app: catalogue, basket, checkout, payments, orders, admin. Writes every change to PostgreSQL in one transaction. | At least 2, behind a load balancer, so one can restart without downtime. | 0.5 vCPU, 512 MB each |
| **Worker** (`apps/worker`) | Does the work that must not wait for a web request: moves outbox rows to the queue, expires unpaid orders, sends emails, processes refunds, runs the scheduled clean-ups. | At least 2. Running several is safe: a job runs once however many workers there are. | 0.5 vCPU, 512 MB each |
| **Web app** (`apps/web`) | The React shop and admin, built to static files. | Served from a CDN, not a server. | n/a |
| **PostgreSQL 16** | The source of truth: orders, stock, coupons, baskets, notifications and the outbox. | Managed service, primary plus a standby in another zone. | 2 vCPU, 4 GB to start |
| **Redis 7** | The BullMQ queues: delayed expiry jobs, email retries, schedules. | Managed service with persistence and failover. | 1 GB |
| **Email service** | Sends confirmation and refund emails. | Managed service. | n/a |

The web app calls the API on the same address under `/api`. Route `/api/*` to the API and everything else to the static files: a CDN behaviour, or an ingress rule if you run Kubernetes. If the API has to live on a different domain, add an API base URL setting to `apps/web/src/api.ts` and set `WEB_ORIGIN` on the API for CORS.

Any container platform fits this shape: Kubernetes, AWS ECS, Google Cloud Run, Fly.io and others.

## 3. Environments and the delivery pipeline

Use three environments:

1. **Local**: Docker Compose, as in the README.
2. **Staging**: the same images and the same kind of managed services as production, with fake data and the payment provider's test mode. Every release passes through here first.
3. **Production**.

On every pull request, the pipeline runs:

1. `pnpm install --frozen-lockfile`
2. `pnpm typecheck` and `pnpm test`
3. `pnpm build`
4. Build the container image and scan it for known vulnerabilities.

When a change merges to `main`, the same pipeline builds the image once, tags it with the commit hash and deploys it to staging. Production gets exactly the image that passed staging, never a rebuild.

## 4. Building the images

One image is used for the API, the worker and the database job, so all three always run the same code. A starting point (not built in this exercise):

```dockerfile
FROM node:22-alpine AS build
WORKDIR /app
RUN corepack enable
COPY . .
RUN pnpm install --frozen-lockfile
RUN pnpm --filter @fena/shared build && pnpm --filter @fena/api build && pnpm --filter @fena/worker build
RUN pnpm deploy --legacy --filter @fena/worker --prod /out/worker && pnpm deploy --legacy --filter @fena/api --prod /out/api

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /out /app
USER node
# API:        node api/dist/main.js
# Worker:     node worker/dist/main.js
# DB release: cd api && npx prisma migrate deploy
CMD ["node", "api/dist/main.js"]
```

Things to check the first time you build it:

- The built `dist` folders of the workspace packages (`@fena/shared`, and `@fena/api` for the worker) end up in the deployed folders.
- The generated Prisma client is included. It is created at build time by `prisma generate`.
- The image runs as a non-root user and contains no `.env` file.

The web app is built separately with `pnpm --filter @fena/web build`, and the contents of `apps/web/dist` are uploaded to the CDN.

## 5. Configuration and secrets

All settings are environment variables. `.env.example` lists them with local values. In staging and production they come from the platform's secret store, never from a file in the image or the repo.

| Variable | Used by | Production value |
| --- | --- | --- |
| `DATABASE_URL` | API, worker | The managed PostgreSQL URL, through a connection pooler (see section 6). Secret. |
| `REDIS_URL` | API, worker | The managed Redis URL with TLS (`rediss://`). Secret. |
| `AUTH_TOKEN_SECRET` | API | A long random value. Secret. Goes away when real sign-in replaces the simulated one. |
| `WEB_ORIGIN` | API | The shop's public address, for CORS. |
| `API_PORT` | API | The port the load balancer targets. |
| `SMTP_HOST`, `SMTP_PORT`, `MAIL_FROM` | API, worker | The email service's settings and a verified sender address. |
| `ORDER_EXPIRY_MINUTES` | API, worker | `10`, as the brief requires. Must be the same on both. |
| `EMAIL_BACKOFF_MS` | Worker | Base delay between email retries. `30000` gives retries after about 30 s and 60 s. |
| `EMAIL_FAILURE_MODE`, `EMAIL_FAIL_COUNT` | API, worker | `none`. These exist only to demonstrate retries. |
| `PAYMENT_LATENCY_MS` | API | Not used once the real provider is in place. |
| `LOG_LEVEL` | API, worker | `log` normally, `debug` while investigating. |

Rotate secrets at least yearly and whenever someone with access leaves.

## 6. The database

**First release.** The repo has no migration files yet, because nothing has been deployed: locally, `pnpm db:push` builds the tables straight from `apps/api/prisma/schema.prisma`. Just before the first production release, create the starting migration once against an empty database (`pnpm --filter @fena/api prisma migrate dev --name init`) and commit it. From then on, every schema change is a migration file reviewed in a pull request. `db push` is never used against staging or production.

**Applying changes.** Each release runs `prisma migrate deploy` as a one-off job before the new code starts.

**Changing the schema safely.** During a rolling release, old and new code run side by side for a few minutes, so every migration must work with both. Use the "expand, then contract" pattern:

1. Add the new column or table. The old code ignores it.
2. Release code that writes to both the old and the new shape, and backfill old rows.
3. Release code that reads only the new shape.
4. In a later release, remove the old column.

Never rename or drop a column in the same release as the code that stops using it.

**Connections.** Every API and worker copy opens its own pool of connections. Put a pooler in front of PostgreSQL (PgBouncer, or the provider's built-in one) before scaling past a handful of copies, and keep the total under the database's limit.

**Backups.** Turn on daily snapshots and point-in-time recovery, and keep them for at least 30 days. Test a full restore into a scratch environment every quarter. A backup you have never restored is only a hope.

## 7. Redis

- Turn on persistence (AOF, written every second) so queued jobs survive a Redis restart.
- Set `maxmemory-policy` to `noeviction`. BullMQ must never have jobs silently evicted.
- Use TLS and a password, and keep Redis on a private network.
- If Redis is lost completely, nothing important is lost: the outbox in PostgreSQL still holds every job that was not finished, and the sweeper expires any unpaid orders whose delayed job is gone.

## 8. Releasing a new version

A normal release takes about 15 minutes of attention:

1. **Merge to `main`.** The pipeline builds the image and deploys it to staging.
2. **Check staging.** Run the database job, then a quick smoke test:
   - `GET /api/health` returns `ok`.
   - Place an order, pay it with the provider's test card, and check that the confirmation email arrives.
   - Request a refund and check that it completes.
   - Leave an order unpaid and check that it expires.
3. **Release to production**, in this order:
   1. Run the database job (`prisma migrate deploy`).
   2. Roll out the API and the worker, a few copies at a time. Each new copy must pass its readiness check before an old one stops.
   3. Upload the new web build to the CDN and refresh `index.html`. The other files have content hashes in their names, so they can stay cached.
4. **Watch for 15 minutes**: error rate, response times, queue depth and failed emails (see section 11).

## 9. Rolling back

- **Code:** redeploy the previous image tag. This takes a few minutes, and it is safe because every migration works with the previous code (section 6).
- **Web app:** point the CDN back to the previous build.
- **Database:** migrations are not rolled back. If one is wrong, ship a new migration that fixes it.
- **Data mistakes** (for example a bad bulk update): restore to a point in time into a separate database, then copy back only the affected rows.

## 10. How it behaves while running

- **Health checks.** `GET /api/health` checks the database connection. Use it as the readiness check, so traffic only reaches copies that can serve it. For the liveness check, use a plain "is the process up" check, so a short database hiccup does not restart every copy at once.
- **Shutting down.** The API and the worker both stop cleanly on `SIGTERM`. The worker finishes the job it is running before it exits. Give each copy a grace period of at least 30 seconds.
- **Restarts and crashes.** Nothing important is held only in memory. If a copy dies halfway, the outbox row is still in PostgreSQL and another worker picks it up. Every job can safely run twice.
- **Many copies at once.** Order expiry, refunds and emails go through the outbox and the queue with the outbox id as the job id, so each runs once. The expiry sweeper and coupon expiry are queue schedulers, so they also run once per interval, not once per copy.
- **When to add copies:**
  - **API:** when CPU stays above about 60% or response times climb.
  - **Worker:** when the email or orders queue keeps growing, or the oldest outbox row gets older than a minute.
  - **Database:** look at slow queries and connection counts first. Add a read replica for the admin order list before making the primary bigger.

## 11. Monitoring and alerts

Ship the logs (standard output) to a central log tool. Each request is logged with an `x-request-id`, taken from the load balancer when present, so one request can be followed across the system.

| Watch | Alert when | First thing to check |
| --- | --- | --- |
| API error rate (HTTP 5xx) | Above 1% for 5 minutes | Recent release; database and Redis health |
| API response time (95th percentile) | Above 1 second for 10 minutes | Slow queries; database CPU; number of copies |
| Age of the oldest unpublished outbox row | Over 1 minute | Are the workers running? Can they reach Redis? |
| Failed jobs per queue | Any failed refund job; more than 5 failed emails an hour | Worker logs for the job id; provider status |
| Orders still `pending_payment` after their expiry time | Any older than 5 minutes | Worker and scheduler health |
| Notifications in `failed` | Any | Email service status; resend from the admin |
| Refunds not completed after 1 hour | Any | Refund job errors; payment provider status |
| PostgreSQL | CPU above 80%, connections above 80% of the limit, replication lag | Slow queries; pooler settings |
| Redis | Memory above 80% | Old completed jobs not being trimmed; queue backlog |

## 12. What to do when something goes wrong

**Emails are not arriving.** Order and payment status are not affected: email runs separately. Check the email service's status page and the worker logs. Once it recovers, open each affected order in the admin and press "Resend" on the failed email.

**Orders are not expiring.** Check that at least one worker is running and connected to Redis. The sweeper runs every minute and expires any overdue orders, so restarting the workers is usually enough.

**Redis is down.** Customers can still browse, check out and pay: the API does not use Redis. Background work waits in the outbox and catches up once Redis is back. Nothing needs to be replayed by hand.

**PostgreSQL is down.** The shop is down: it is the source of truth. The managed service should fail over to the standby automatically. If it does not, follow the provider's failover procedure.

**The payment provider is down.** Payments fail with a clear message, and the order stays pending until it expires, which releases its stock and coupons. Customers can try again once the provider recovers.

## 13. Security and personal data

- No card data is stored. An order keeps only the provider's payment reference.
- Email addresses, names, phone numbers and addresses are personal data. Limit who can query the production database, and log that access.
- Encrypt data at rest (the managed services' default) and in transit (TLS everywhere, including to PostgreSQL and Redis).
- Agree retention periods. For example: keep orders as long as the law requires for accounting, and clear published outbox rows and old job records after 90 days.
- Support data access and deletion requests: delete or anonymise the customer's personal details, and keep the order amounts the law requires.
- Scan dependencies and images in the pipeline, and patch critical issues within days.
