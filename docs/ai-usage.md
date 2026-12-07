# AI-assisted development

Claude (Anthropic) was used throughout as a pair engineer working from a written plan. I owned the
requirements, the decisions and the reviews; the AI drafted, implemented and checked, and every
proposal went through review before it was built.

## How it was used

| Stage | What the AI did | What I did |
| --- | --- | --- |
| Analyse requirements | Read the brief and listed open business and technical questions, each with a proposed answer, in a shared planning document | Reviewed it in two rounds of document comments and set the business rules: delivery and billing addresses, configurable NET/GROSS taxation per country, coupon ownership, multi-use and date validity, seeded delivery methods, sign-in required before ordering |
| Research | Gathered current facts on request: VAT rates, NestJS adapter performance, BullMQ retry options | Set the architecture direction: enterprise-grade structure, readiness for clustering, BullMQ with Redis as the default queue, Prisma, Tailwind, minimal dependencies |
| Plan | Turned the decisions into a data model, order lifecycle, pricing formulas, architecture and a phased plan with test scenarios | Set the deadline and constraints: mocks wherever possible, no database in tests, nothing sensitive stored |
| Implement | Built the code in steps, committing after each with tests | Reviewed each step and the decisions it raised |
| Review and validate | Ran the test suite, ran the stack end to end against Postgres and Redis, and drove the web app in a headless browser at phone and desktop sizes | Ran it locally and reviewed behaviour and documents |
| Correct issues | Fixed what those runs found, for example the order page redirecting to sign-in on a full reload before the stored session was checked, and a Tailwind v4 change in how custom classes are composed | Tested the API and storefront myself and reported defects and gaps: an API validation bug, responsiveness, business-rule checks, local setup issues |

## Representative interactions

My own prompts and review comments, quoted as written (lightly trimmed), each followed by the decision it led to.

### Planning and requirements

> "Let's define a complete plan, and the #1 item in the list is highlighting and answering open questions regarding business rules and technical stack. Please read through business requirements, raise any open points to me, and do the same for the technical stack."

I started with the gaps in the brief, not with code. The result was a planning document with every open question and a proposed answer, which I reviewed in two rounds of comments before any implementation began.

> On coupons: "Coupons might be single-use or multiple-use, depending on an isMultiUse flag. 'expired' should depend on startDate and endDate, marked expired by a recurring job. Deactivate single-use coupons once the order is placed, activate once the order is expired or cancelled."

I defined the coupon lifecycle myself. It became guarded updates in the order transaction, so two orders cannot both use the same single-use coupon, plus a scheduled job that sets the `expired` flag.

> On sensitive data: "Make sure you do not store sensitive information."

Orders keep only the payment provider's reference. No card data is collected or stored.

### Architecture and technology

> On the framework: "While designing application architecture, keep in context that, as we scale, we will need clustering. NestJS might be a better enterprise-scale option."

I chose NestJS for its module structure, dependency injection and guards, on the Fastify adapter for throughput. Both the API and the worker are stateless, so each can run as many copies as needed.

> On live status polling: "Explain the need of it. Why not reflect up-to-date order status when the page loads?"

I rejected polling as unjustified load. Pages load fresh data when opened or focused, and the browser counts down to expiry locally.

> On testing: "No real DB tests. Use fake data, store in JSON in files."

I set this to keep tests fast and free of infrastructure. It shaped the design: domain services depend on repository interfaces, and an in-memory store keeps each guarded update atomic, so the stock and coupon race tests still prove something.

### Reviewing and correcting

I tested the API and the storefront myself and fed problems back as review comments:

> "Found a bug - for the API, PATCH of basket details doesn't allow to send address fields OR address ID"

Found by calling the API directly. The endpoint now accepts either a saved address id or the address fields, and a wrong body gets an error that lists the accepted formats.

> "What about responsiveness?"

Every page was checked at four screen widths, from a small phone to desktop, with no sideways scrolling.

> "Is it possible to refund unpaid order?"

A check of a business rule: only paid orders can be refunded. An unpaid order is cancelled or expires, which releases its stock and coupons.

Two more calls I made during review:

- **Data model:** customers and products follow the brief's data structures (`deliveryCountry`, `orderCurrency`, `discountCoupons`, `inStock`, `priceList`), with `deliveryCountry` treated as the default country for estimating VAT in the basket, while the delivery address decides it at checkout.
- **Database:** no migration files until there is a deployed instance, because until then every database starts clean.

## What was checked by hand

- Every business rule in [decisions.md](decisions.md) against the code and tests
- The money maths (NET vs GROSS, rounding) against worked examples
- The end-to-end flows listed in the README's "Things to try"
