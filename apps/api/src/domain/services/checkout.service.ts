import {
  MAX_ORDER_LINES,
  priceIn,
  type AddressChoice,
  type CheckoutRequestParsed,
  type OrderDto,
  type QuoteDto,
} from '@fena/shared';
import type { DomainConfig } from '../config';
import { DomainError, notFound } from '../errors';
import { JOB } from '../jobs';
import { toOrderDto } from '../mappers';
import type { Clock, Repos, Store } from '../ports';
import { EMPTY_BASKET_DETAILS, type AddressRec, type AddressSnapshot, type OrderLineRec } from '../types';
import type { BasketService } from './basket.service';
import { normaliseCode, validateCoupons } from './coupon-rules';
import { priceItems } from './pricing-context';

const snapshot = (a: AddressRec | AddressSnapshot): AddressSnapshot => ({
  firstName: a.firstName,
  lastName: a.lastName,
  line1: a.line1,
  line2: a.line2 ?? null,
  city: a.city,
  postcode: a.postcode,
  country: a.country,
  phone: a.phone,
});

export class CheckoutService {
  constructor(
    private readonly store: Store,
    private readonly clock: Clock,
    private readonly config: DomainConfig,
    private readonly baskets: BasketService,
  ) {}

  /** Everything the review step needs; nothing is reserved. */
  async quote(customerId: string, req: CheckoutRequestParsed): Promise<QuoteDto> {
    const draft = await this.prepare(this.store, customerId, req);
    const couponsOk = draft.coupons.results.every((r) => r.accepted);
    return {
      basketId: draft.basket.id,
      currency: draft.basket.currency,
      deliveryCountry: draft.delivery.country,
      taxationType: draft.tax.taxationType,
      taxRateBps: draft.tax.rateBps,
      deliveryMethodId: draft.method.id,
      lines: draft.priced.lines,
      coupons: draft.coupons.results.map((r) => ({
        ...r,
        discountMinor: r.accepted ? draft.priced.result.couponDiscounts.find((d) => d.code === r.code)?.discountMinor : undefined,
      })),
      couponDiscounts: draft.priced.result.couponDiscounts,
      available: draft.priced.result.available,
      totals: draft.priced.result.totals,
      canPlaceOrder: draft.priced.result.available && draft.priced.problems.length === 0 && couponsOk,
      problems: draft.priced.problems,
    };
  }

  /**
   * Places the order in ONE transaction: re-price from current data, decrement stock with guarded
   * updates, hold coupons, insert order + line/coupon snapshots, write the expiry outbox row, empty the basket.
   * Any failure rolls everything back.
   */
  async placeOrder(customerId: string, req: CheckoutRequestParsed): Promise<OrderDto> {
    const orderId = await this.store.transaction(async (tx) => {
      const now = this.clock.now();
      const draft = await this.prepare(tx, customerId, req);
      const { priced, coupons, basket } = draft;
      if (!priced.result.available || !priced.result.totals) {
        throw new DomainError('PRICE_NOT_AVAILABLE', `Some items are not available in ${basket.currency}`, {
          problems: priced.problems,
        });
      }
      const rejected = coupons.results.filter((r) => !r.accepted);
      if (rejected.length) throw new DomainError('COUPON_REJECTED', rejected[0].error!, { coupons: coupons.results });

      // Stock: guarded decrements in a stable order (avoids lock-order deadlocks between orders).
      const backorders = new Map<string, number>();
      for (const line of [...priced.lines].sort((a, b) => a.productId.localeCompare(b.productId))) {
        const stockAfter = await tx.catalog.decrementStock(line.productId, line.quantity);
        if (stockAfter === null) {
          throw new DomainError('OUT_OF_STOCK', `${line.name} is out of stock or has too few units left`, {
            productId: line.productId,
          });
        }
        backorders.set(line.productId, Math.min(line.quantity, Math.max(0, -stockAfter)));
      }

      // Coupons: single-use coupons are deactivated while held (first come, first served).
      for (const c of coupons.accepted) {
        if (!c.isMultiUse && !(await tx.coupons.deactivateSingleUse(c.id))) {
          throw new DomainError('COUPON_UNAVAILABLE', `Coupon ${c.code} has just been used`, { code: c.code });
        }
      }

      const delivery = await this.persistAddress(tx, customerId, draft.deliveryChoice, draft.delivery, false);
      const billing = draft.billingChoice
        ? await this.persistAddress(tx, customerId, draft.billingChoice, draft.billing, !draft.hasBillingAddress)
        : draft.billing;

      const totals = priced.result.totals;
      const lines: OrderLineRec[] = priced.lines.map((l) => {
        const product = draft.products.find((p) => p.id === l.productId)!;
        return {
          productId: l.productId,
          name: l.name,
          category: l.category,
          quantity: l.quantity,
          unitNetMinor: priceIn(product.priceList, basket.currency)!,
          unitPriceMinor: l.unitPriceMinor!,
          lineAmountMinor: l.lineAmountMinor!,
          discountMinor: l.discountMinor,
          backorderQuantity: backorders.get(l.productId) ?? 0,
        };
      });
      const expiresAt = new Date(now.getTime() + this.config.orderExpiryMinutes * 60_000);
      const order = await tx.orders.create(
        {
          customerId,
          email: draft.customer.email,
          status: 'pending_payment',
          paymentStatus: 'awaiting_payment',
          currency: basket.currency,
          deliveryCountry: delivery.country,
          taxRateBps: draft.tax.rateBps,
          taxationType: draft.tax.taxationType,
          deliveryMethodId: draft.method.id,
          deliveryMethodName: draft.method.name,
          shippingNetMinor: draft.shippingNetMinor,
          subtotalMinor: totals.subtotalMinor,
          discountMinor: totals.discountMinor,
          shippingMinor: totals.shippingMinor,
          taxMinor: totals.taxMinor,
          totalMinor: totals.totalMinor,
          deliveryAddress: delivery,
          billingAddress: billing,
          expiresAt,
        },
        lines,
        coupons.accepted.map((c) => ({
          couponId: c.id,
          code: c.code,
          discountPercentage: c.discountPercentage,
          category: c.category,
          discountMinor: priced.result.couponDiscounts.find((d) => d.code === c.code)?.discountMinor ?? 0,
        })),
      );
      await tx.coupons.createCouponOrders(order.id, coupons.accepted.map((c) => c.id), 'held');
      const backordered = lines.filter((l) => l.backorderQuantity > 0);
      await tx.orders.addEvent(
        order.id,
        'order_placed',
        `Order placed, awaiting payment until ${expiresAt.toISOString()}` +
          (backordered.length ? ` (backorder: ${backordered.map((l) => `${l.backorderQuantity}× ${l.name}`).join(', ')})` : ''),
      );
      await tx.outbox.add(JOB.ORDER_EXPIRE, { orderId: order.id }, expiresAt);
      await tx.baskets.clearItems(basket.id);
      // New addresses were saved to the address book above, so the next order starts fresh.
      await tx.baskets.update(basket.id, { details: { ...EMPTY_BASKET_DETAILS } });
      return order.id;
    });
    const order = (await this.store.orders.findById(orderId))!;
    return toOrderDto(order, this.clock.now(), null, 'customer');
  }

  private async prepare(repos: Repos, customerId: string, req: CheckoutRequestParsed) {
    const customer = await repos.customers.findById(customerId);
    if (!customer) throw new DomainError('UNAUTHENTICATED', 'Not signed in');
    const basket = await this.baskets.load(req.basketId, customerId, repos);
    if (basket.customerId !== customerId) throw notFound('Basket');
    if (basket.items.length === 0) throw new DomainError('BASKET_EMPTY', 'Your basket is empty');
    if (basket.items.length > MAX_ORDER_LINES) {
      throw new DomainError('BASKET_TOO_LARGE', `At most ${MAX_ORDER_LINES} lines per order`);
    }

    // Fields left out of the request fall back to the choices saved on the basket.
    const deliveryChoice = req.delivery ?? basket.details.delivery;
    const billingChoice = req.billing ?? basket.details.billing;
    const deliveryMethodId = req.deliveryMethodId ?? basket.details.deliveryMethodId;
    if (!deliveryChoice) throw new DomainError('VALIDATION_FAILED', 'Choose a delivery address');
    if (!deliveryMethodId) throw new DomainError('VALIDATION_FAILED', 'Choose a delivery method');

    const addresses = await repos.customers.listAddresses(customerId);
    const delivery = this.resolveAddress(deliveryChoice, addresses);
    const billingAddress = addresses.find((a) => a.isBilling);
    const billing = billingChoice
      ? this.resolveAddress(billingChoice, addresses)
      : billingAddress
        ? snapshot(billingAddress)
        : delivery;

    // Tax follows the delivery country.
    const tax = await repos.catalog.getTaxProfile(delivery.country);
    if (!tax) throw new DomainError('VALIDATION_FAILED', `We do not deliver to ${delivery.country}`);
    const method = await repos.catalog.getDeliveryMethod(deliveryMethodId);
    if (!method) throw notFound('Delivery method');
    const shippingNetMinor = priceIn(method.priceList, basket.currency)!;

    const products = await repos.catalog.findProducts(basket.items.map((i) => i.productId));
    const settings = await repos.catalog.getSettings();
    const codes = req.couponCodes.map(normaliseCode);
    const found = codes.length ? await repos.coupons.findByCodes([...new Set(codes)]) : [];
    const productById = new Map(products.map((p) => [p.id, p]));
    const coupons = validateCoupons(codes, found, {
      customerId,
      lineCategories: basket.items.filter((i) => productById.has(i.productId)).map((i) => productById.get(i.productId)!.category),
      now: this.clock.now(),
      maxCouponsPerOrder: settings.maxCouponsPerOrder,
    });
    const priced = priceItems({
      items: basket.items,
      products,
      currency: basket.currency,
      tax,
      shippingNetMinor,
      coupons: coupons.accepted.map((c) => ({ code: c.code, discountPercentage: c.discountPercentage, category: c.category })),
    });
    return {
      customer,
      basket,
      products,
      deliveryChoice,
      billingChoice,
      delivery,
      billing,
      hasBillingAddress: !!billingAddress,
      tax,
      method,
      shippingNetMinor,
      coupons,
      priced,
    };
  }

  private resolveAddress(choice: AddressChoice, addresses: AddressRec[]): AddressSnapshot {
    if ('savedAddressId' in choice) {
      const saved = addresses.find((a) => a.id === choice.savedAddressId);
      if (!saved) throw notFound('Address');
      return snapshot(saved);
    }
    return snapshot({ ...choice.address, line2: choice.address.line2 ?? null });
  }

  private async persistAddress(
    tx: Repos,
    customerId: string,
    choice: AddressChoice,
    resolved: AddressSnapshot,
    isBilling: boolean,
  ): Promise<AddressSnapshot> {
    if ('address' in choice && choice.save) await tx.customers.createAddress(customerId, resolved, isBilling);
    return resolved;
  }
}
