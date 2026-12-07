import {
  MAX_LINE_QUANTITY,
  MAX_ORDER_LINES,
  type BasketDetailsRequest,
  type BasketDto,
  type Country,
  type Currency,
  type DeliveryMethodDto,
  type ProductDto,
  type StoreConfigDto,
  priceIn,
} from '@fena/shared';
import { DomainError, notFound } from '../errors';
import { Repos, Store, UniqueViolationError } from '../ports';
import type { BasketDetailsRec, BasketRec } from '../types';
import { priceItems } from './pricing-context';

export class CatalogService {
  constructor(private readonly store: Store) {}

  async listProducts(currency: Currency): Promise<ProductDto[]> {
    return (await this.store.catalog.listProducts()).map((p) => ({
      id: p.id,
      name: p.name,
      shortDescription: p.shortDescription,
      category: p.category,
      inStock: p.inStock,
      allowSellingWhenOutOfStock: p.allowSellingWhenOutOfStock,
      priceList: p.priceList,
      priceMinor: priceIn(p.priceList, currency),
      purchasable: p.inStock > 0 || p.allowSellingWhenOutOfStock,
    }));
  }

  async config(): Promise<StoreConfigDto> {
    const [taxProfiles, deliveryMethods, settings] = await Promise.all([
      this.store.catalog.listTaxProfiles(),
      this.store.catalog.listDeliveryMethods(),
      this.store.catalog.getSettings(),
    ]);
    return {
      countries: ['GB', 'IE'],
      currencies: ['GBP', 'EUR'],
      taxProfiles,
      deliveryMethods: deliveryMethods.map(({ sortOrder: _s, ...d }) => d),
      maxCouponsPerOrder: settings.maxCouponsPerOrder,
    };
  }

  /** Delivery (shipping) methods in display order; with a currency, also the net price in it. */
  async listDeliveryMethods(currency?: Currency): Promise<DeliveryMethodDto[]> {
    return (await this.store.catalog.listDeliveryMethods()).map(({ sortOrder: _s, ...d }) => ({
      ...d,
      ...(currency ? { priceMinor: priceIn(d.priceList, currency)! } : {}),
    }));
  }
}

/**
 * Server-side baskets. A guest basket is reachable by its unguessable id; a customer's basket
 * only by that customer. On sign-in the guest basket merges into the customer's basket.
 */
export class BasketService {
  constructor(private readonly store: Store) {}

  async create(customerId: string | null, currency: Currency, country: Country): Promise<BasketDto> {
    if (customerId) {
      const existing = await this.store.baskets.findByCustomer(customerId);
      if (existing) {
        await this.store.baskets.update(existing.id, { currency, country });
        return this.view(existing.id, customerId);
      }
    }
    try {
      const basket = await this.store.baskets.create({ customerId, currency, country });
      return this.view(basket.id, customerId);
    } catch (err) {
      // Two tabs creating the customer's basket at once: return the winner's.
      if (err instanceof UniqueViolationError && customerId) {
        const b = await this.store.baskets.findByCustomer(customerId);
        if (b) return this.view(b.id, customerId);
      }
      throw err;
    }
  }

  /** Loads a basket the caller may access. */
  async load(basketId: string, customerId: string | null, repos: Repos = this.store): Promise<BasketRec> {
    const basket = await repos.baskets.findById(basketId);
    // TODO(auth): bind guest baskets to a session cookie instead of trusting possession of the id.
    if (!basket || (basket.customerId !== null && basket.customerId !== customerId)) throw notFound('Basket');
    return basket;
  }

  async view(basketId: string, customerId: string | null): Promise<BasketDto> {
    const basket = await this.load(basketId, customerId);
    const [products, tax] = await Promise.all([
      this.store.catalog.findProducts(basket.items.map((i) => i.productId)),
      this.store.catalog.getTaxProfile(basket.country),
    ]);
    if (!tax) throw notFound('Tax profile');
    const priced = priceItems({ items: basket.items, products, currency: basket.currency, tax, shippingNetMinor: 0 });
    return {
      id: basket.id,
      customerId: basket.customerId,
      currency: basket.currency,
      country: basket.country,
      taxationType: tax.taxationType,
      taxRateBps: tax.rateBps,
      lines: priced.lines,
      available: priced.result.available,
      totals: priced.result.totals,
      itemCount: basket.items.reduce((s, i) => s + i.quantity, 0),
      details: basket.details,
    };
  }

  /** Currency/country switch: stored on the basket so every later price uses it. */
  async update(basketId: string, customerId: string | null, data: { currency?: Currency; country?: Country }) {
    await this.load(basketId, customerId);
    await this.store.baskets.update(basketId, data);
    return this.view(basketId, customerId);
  }

  /**
   * Saves checkout choices (delivery address, billing address, delivery method) on the customer's basket.
   * Omitted fields stay as they are; null clears. Choices are checked now and again at checkout.
   */
  async updateDetails(basketId: string, customerId: string, req: BasketDetailsRequest): Promise<BasketDto> {
    const basket = await this.load(basketId, customerId);
    if (basket.customerId !== customerId) throw notFound('Basket');
    const savedIds = [req.delivery, req.billing].flatMap((c) => (c && 'savedAddressId' in c ? [c.savedAddressId] : []));
    if (savedIds.length) {
      const own = new Set((await this.store.customers.listAddresses(customerId)).map((a) => a.id));
      if (savedIds.some((id) => !own.has(id))) throw notFound('Address');
    }
    if (req.deliveryMethodId && !(await this.store.catalog.getDeliveryMethod(req.deliveryMethodId))) {
      throw notFound('Delivery method');
    }
    const details: BasketDetailsRec = { ...basket.details };
    if (req.delivery !== undefined) details.delivery = req.delivery;
    if (req.billing !== undefined) details.billing = req.billing;
    if (req.deliveryMethodId !== undefined) details.deliveryMethodId = req.deliveryMethodId;
    await this.store.baskets.update(basketId, { details });
    return this.view(basketId, customerId);
  }

  async setItem(basketId: string, customerId: string | null, productId: string, quantity: number): Promise<BasketDto> {
    const basket = await this.load(basketId, customerId);
    if (quantity > 0) {
      const [product] = await this.store.catalog.findProducts([productId]);
      if (!product) throw notFound('Product');
      const isNew = !basket.items.some((i) => i.productId === productId);
      if (isNew && priceIn(product.priceList, basket.currency) === null) {
        throw new DomainError('PRICE_NOT_AVAILABLE', `${product.name} is not available in ${basket.currency}`);
      }
      if (isNew && basket.items.length >= MAX_ORDER_LINES) {
        throw new DomainError('BASKET_TOO_LARGE', `A basket can hold at most ${MAX_ORDER_LINES} different products`);
      }
      if (!product.allowSellingWhenOutOfStock && quantity > Math.max(product.inStock, 0)) {
        throw new DomainError(
          'OUT_OF_STOCK',
          product.inStock > 0 ? `Only ${product.inStock} of ${product.name} left` : `${product.name} is out of stock`,
          { productId, available: Math.max(product.inStock, 0) },
        );
      }
    }
    await this.store.baskets.setItem(basketId, productId, quantity);
    return this.view(basketId, customerId);
  }

  /**
   * Merge a guest basket into the customer's basket on sign-in. Quantities are summed (capped at 99);
   * the guest basket's currency and country win because they reflect what the shopper was just looking at.
   */
  async mergeOnSignIn(customerId: string, guestBasketId?: string): Promise<string | null> {
    return this.store.transaction(async (tx) => {
      const guest = guestBasketId ? await tx.baskets.findById(guestBasketId) : null;
      const usableGuest = guest && guest.customerId === null ? guest : null;
      const own = await tx.baskets.findByCustomer(customerId);
      if (!usableGuest) return own?.id ?? null;
      if (!own) {
        await tx.baskets.update(usableGuest.id, { customerId });
        return usableGuest.id;
      }
      for (const item of usableGuest.items) {
        const current = own.items.find((i) => i.productId === item.productId)?.quantity ?? 0;
        const isNew = current === 0;
        if (isNew && own.items.length >= MAX_ORDER_LINES) continue;
        await tx.baskets.setItem(own.id, item.productId, Math.min(MAX_LINE_QUANTITY, current + item.quantity));
        if (isNew) own.items.push({ productId: item.productId, quantity: item.quantity });
      }
      await tx.baskets.update(own.id, { currency: usableGuest.currency, country: usableGuest.country });
      await tx.baskets.delete(usableGuest.id);
      return own.id;
    });
  }
}
