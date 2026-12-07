# Fena Orders module

Orders module for a small e-commerce shop: browse products, basket, checkout with coupons and
VAT for the UK and Ireland, simulated payments, automatic expiry of unpaid orders, confirmation
emails with retries, full refunds and an orders admin.

| Part | Stack |
| --- | --- |
| API | NestJS 11 on Fastify, TypeScript, Zod validation, Swagger docs |
| Worker | NestJS standalone app: outbox relay, BullMQ processors and schedulers |
| Data | PostgreSQL 16 with Prisma; Redis 7 for BullMQ |
| Web | React 19, Vite, React Router, Tailwind CSS |
| Email | Nodemailer to Mailpit (local inbox) |
| Tests | Jest, JSON fixtures, in-memory repositories (no database needed) |

More detail:
- [Architecture](docs/architecture.md): production architecture diagram, what is implemented or simulated, production readiness
- [Deployment](docs/deployment.md): step-by-step guide to production: what to replace first, what runs, pipeline, configuration, database, releases and rollback, monitoring, incident playbook
- [Decisions and assumptions](docs/decisions.md): technical choices, business rules, known limitations
- [AI-assisted development](docs/ai-usage.md)

## Prerequisites

- Node.js 20 or newer (22 LTS recommended) and pnpm 10 (`corepack enable`)
- Docker with Docker Compose, for Postgres, Redis and Mailpit

## Run it locally

Run these from the repository root. The code block has no comments, so it pastes cleanly into
zsh (which does not treat `#` as a comment by default):

```bash
cp .env.example .env
docker compose up -d --wait
pnpm install
pnpm db:push
pnpm db:seed
pnpm dev
```

1. `.env` gets dummy local values only.
2. Compose starts Postgres (5432), Redis (6379) and Mailpit (SMTP 1025, inbox 8025).
3. `db:push` creates the tables from `apps/api/prisma/schema.prisma` (no migration files: nothing is deployed yet, so every database starts clean); `db:seed` loads fake customers, products, coupons, tax profiles and delivery methods. Customers and products use the brief's data format; `SEED_FILE=path/to/data.json pnpm db:seed` loads your own file in that format (see [decisions](docs/decisions.md)).
4. `pnpm dev` builds once, then runs the API, the worker and the web app with reload in one terminal (`scripts/dev.mjs`). Ctrl+C stops all of them; pnpm itself still prints a one-line `ELIFECYCLE` notice on Ctrl+C, which is harmless.

| What | URL |
| --- | --- |
| Shop and orders admin | http://localhost:5173 |
| API | http://localhost:3000/api |
| API docs (Swagger) | http://localhost:3000/api/docs |
| Email inbox (Mailpit) | http://localhost:8025 |

Sign in with one of the seeded customers (email only, no password): `alex@example.com` (GB, GBP),
`bea@example.com` (IE, EUR) or `chris@example.com` (GB, EUR, no saved addresses).

`pnpm db:reset` drops the data, recreates the tables from the schema and seeds again. `docker compose down` stops the containers
(`-v` also deletes the database volume).

### Things to try

| Scenario | How |
| --- | --- |
| Prices with or without VAT | Switch the country (GB 20%, IE 23%) and currency in the header |
| Product with no price in a currency | `tv-55` has no EUR price, `charger-eu` no GBP price: shown as N/A |
| Last unit and backorders | `lamp-arc` has 1 left; `shelf-made-to-order` sells beyond stock (backorder) |
| Coupons | `WELCOME10` (all), `FURNITURE20` (category), `TECH15` (single use), `ALEX25` (Alex's own), `BEA5` (Bea's own), `CHRIS50` (Chris's own, expired), `OLD30` (expired), `SOON40` (not started), `SHORT5` (expires 15 minutes after seeding) |
| Failed then successful payment | On the order page use "Pay (failure)", then "Pay (success)" |
| Expiry | Leave an order unpaid: it expires after 10 minutes, even with the browser closed. Set `ORDER_EXPIRY_MINUTES=1` in `.env` to see it sooner |
| Email retries | Set `EMAIL_FAILURE_MODE=first_n` (fails the first `EMAIL_FAIL_COUNT` attempts) or `always`, and `EMAIL_BACKOFF_MS=2000`; watch the order's Emails panel in the admin and "Resend" |
| Refunds | Request a full refund from the order page or the admin; reason "other" waits for a restock decision in the admin |

## Tests

```bash
pnpm test          # 89 tests: shared pricing (27) and API domain (62)
pnpm typecheck
```

Tests need no database, Redis or network: services run against in-memory repositories loaded from
JSON fixtures (`apps/api/test/fixtures/store.json`, `packages/shared/test/fixtures/pricing-cases.json`).

## Repository layout

```
apps/api        NestJS API; src/domain holds the domain services, ports and both stores (Prisma, in-memory)
apps/worker     Worker process: outbox relay, queue processors, schedulers
apps/web        React web app
packages/shared Types, Zod schemas and the pure price calculator, used by all three
docs            Architecture, decisions, AI usage
```

## Configuration

All settings are environment variables; see [.env.example](.env.example). Notable ones:
`ORDER_EXPIRY_MINUTES` (10), `EMAIL_FAILURE_MODE` (`none` | `always` | `first_n`), `EMAIL_FAIL_COUNT`,
`EMAIL_BACKOFF_MS` (30000), `PAYMENT_LATENCY_MS` (300). The coupon limit per order is stored in the
`store_settings` table (seeded as 1); tax rates and taxation types in `tax_profiles`.
