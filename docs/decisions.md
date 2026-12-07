# Decisions, assumptions and limitations

## Technical decisions

| Decision | Why |
| --- | --- |
| NestJS on the Fastify adapter | Modules, dependency injection and guards give a structure that scales with a team; Fastify is faster than Express. Clustering comes from stateless processes, not the framework |
| PostgreSQL + Prisma | Transactions and guarded `updateMany` calls give atomic stock, coupon and status changes without raw SQL. Raw SQL is used once: `FOR UPDATE SKIP LOCKED` in the outbox relay |
| BullMQ on Redis, fed by a transactional outbox | Delayed jobs, retries with backoff and schedulers out of the box. The outbox makes "state saved" and "job queued" atomic, so a crash can never lose an expiry or an email |
| Separate API and worker processes | Different workloads scale separately; background work never runs inside a request |
| Domain behind ports | Services depend on repository interfaces (`apps/api/src/domain/ports.ts`). Prisma implements them in production, an in-memory store in tests |
| Integer minor units, rates in basis points | No floating point in money maths; rounding is half-up in one place (`packages/shared/src/pricing.ts`) |
| One price calculator shared by API and web | The basket preview and the stored order use the same code; the server's result is the one stored |
| Zod schemas in a shared package | One definition validates requests in the API and types the web client |
| No polling in the web app | Data loads on page open and tab focus; the expiry countdown runs in the browser and refetches once at zero |
| Minimal dependencies in the web app | React Router and Tailwind only; a small typed `fetch` wrapper instead of a data-fetching library |
| Tests without a database | Fast and dependency-free. The in-memory store keeps each guarded update atomic and journals writes to roll back failed transactions, so race and rollback rules are still exercised |

## Business rules and assumptions

**Data structures from the brief**
Customers and products keep the brief's field names (section 6) in the API, the seed file and the database. Where a nested field cannot be a relational column, it is split and joined back in code.

| Brief | Here |
| --- | --- |
| `customer.deliveryCountry` | Same name. The customer's default country: sets the shop and basket country at sign-in, so the basket can estimate VAT. At checkout, VAT follows the delivery address. |
| `customer.orderCurrency` | Same name. The default currency at sign-in; the shopper can switch it before checkout. |
| `customer.completedOrdersCount`, `abandonedOrdersCount` | Same names. Incremented when an order is paid, and when one expires unpaid. |
| `customer.discountCoupons[]` | Coupons owned by the customer (`coupons.owner_customer_id`), returned as `discountCoupons` with the brief's four fields. Coupons with no owner are shop-wide. Extensions: `isMultiUse`, `isActive`, `startDate`, `endDate`. |
| `coupon.expired` | Kept. Checkout also checks the dates, and a recurring job sets `expired` once `endDate` passes. A seed coupon marked expired with no dates gets an end date in the past. |
| `product.inStock` | Same name: units available to sell, reserved at order placement. May go negative with `allowSellingWhenOutOfStock` (backorder). |
| `product.priceList.gbpMinor`, `eurMinor` | Same shape in the API and seed; columns `price_list_gbp_minor` / `price_list_eur_minor`. Optional: a missing price means N/A in that currency. Delivery methods use the same `priceList` shape. |

`pnpm db:seed` loads `apps/api/src/seed/seed-data.json`. To load a file in the brief's format instead, run `SEED_FILE=path/to/data.json pnpm db:seed`; a file with only `customers` and `products` gets the default tax profiles, delivery methods and settings.

**Customers and sign-in**
- Sign-in is required to place an order (no guest checkout). It is simulated: email only, trimmed and case-insensitive. An unknown or malformed email gets one generic "Invalid login credentials" error.
- Browsing and the basket work without signing in; a guest basket merges into the customer's basket on sign-in (quantities added, capped at 99).
- A signed-in customer can save checkout details on the basket (`PATCH /api/baskets/:id/details`: delivery address, billing address, delivery method; saved address or new one; `null` clears). Checkout uses them for any field its request leaves out, checks them again, and clears them once the order is placed. `GET /api/delivery-methods?currency=` lists the methods with their price.

**Currency, country and tax**
- Country (GB, IE) and currency (GBP, EUR) can be switched anywhere except checkout. Both are stored on the server-side basket, and switching re-prices everything.
- Products and delivery methods have a net price per currency. A missing price shows N/A: the product cannot be added, and a basket holding it cannot be checked out.
- Tax rates and taxation type are configured per country (`tax_profiles`): GB 20%, IE 23%, both GROSS. NET adds tax on top of net prices; GROSS shows tax-inclusive prices (net grossed up per unit) and extracts the tax from the total.
- At checkout, tax follows the delivery address country. The order stores the rate and taxation type it used.
- Discounts reduce the taxable amount. Delivery is taxed at the goods rate and never discounted.

**Stock**
- Stock is `inStock` (units available to sell), reserved when the order is placed and released on expiry or cancel.
- With `allowSellingWhenOutOfStock`, `inStock` may go negative and the line is marked as backorder. Without it, the basket and checkout refuse more than is available.
- A refund restocks depending on the reason: `customer_return` and `not_shipped` restock, `faulty_item` is written off, `other` waits for an admin decision (placeholder for an inspection workflow).

**Coupons**
- A coupon may have an owner (only the owner can use it) or none (anyone, first come first served).
- `isMultiUse` decides single or multiple use. A single-use coupon is deactivated when an order using it is placed and reactivated if that order expires or is cancelled. It is not reactivated by a refund. Each coupon keeps references to its orders (`coupon_orders`).
- Validity uses `startDate` and `endDate`, checked at checkout. A scheduler sets the `expired` flag every 5 minutes for reporting.
- The number of coupons per order is configurable (seeded as 1). With more, at most one per category plus one whole-order coupon, applied one after another (20% then 10% = 28% off), capped at 100%. A category coupon only discounts lines of that category; a coupon matching no line is rejected.

**Orders, payments, emails, refunds**
- An unpaid order expires 10 minutes after creation, independently of the browser. Expiry increments `abandonedOrdersCount`; a customer cancel does not.
- Payment attempts can be retried until the order is paid or expires. A payment that arrives after expiry or a cancel is voided.
- Only the outcome, time and the provider's reference are stored for a payment: never card data.
- Confirmation and refund emails are sent in the background, 3 attempts with exponential backoff, then marked failed with a "Resend" action.
- Full refunds only, at most once per order, requested by the customer or the admin.
- `completedOrdersCount` increments on payment and is not reduced by a refund.

## Known limitations

- **No real authentication.** Email-only sign-in and an open admin area; every place a real check belongs carries a `TODO(auth)` comment.
- **No tests against a real database.** The in-memory store proves the rules but not the SQL; the Prisma store was checked by hand against a running Postgres.
- **Payment provider is in-process.** No webhooks or reconciliation; a crash between a successful charge and the database commit would leave an unrecorded charge (a real provider's webhook would recover it).
- **No inventory per warehouse, no shipping or fulfilment states**, no partial refunds.
- **Admin list** is paged with offset pagination; fine for this size, keyset pagination at scale.
- **Prices are not locked between quote and placement.** Placement re-prices from current data, so a price change between the two applies the new price.
- **Email templates are in code** and English only.
