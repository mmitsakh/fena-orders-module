import {
  priceIn,
  priceBasket,
  type Currency,
  type PricedLineDto,
  type PricingCouponInput,
  type PricingResult,
} from '@fena/shared';
import type { BasketItemRec, ProductRec, TaxProfileRec } from '../types';

export interface PricedBasket {
  result: PricingResult;
  lines: PricedLineDto[];
  /** Human-readable reasons the basket cannot be ordered right now. */
  problems: string[];
}

/** Joins basket items with products and runs the shared calculator. */
export function priceItems(args: {
  items: BasketItemRec[];
  products: ProductRec[];
  currency: Currency;
  tax: TaxProfileRec;
  shippingNetMinor: number;
  coupons?: PricingCouponInput[];
}): PricedBasket {
  const byId = new Map(args.products.map((p) => [p.id, p]));
  const problems: string[] = [];
  const known = args.items.filter((i) => {
    if (byId.has(i.productId)) return true;
    problems.push(`Product ${i.productId} is no longer sold`);
    return false;
  });
  const result = priceBasket({
    taxationType: args.tax.taxationType,
    taxRateBps: args.tax.rateBps,
    shippingNetMinor: args.shippingNetMinor,
    coupons: args.coupons,
    lines: known.map((i) => {
      const p = byId.get(i.productId)!;
      return { key: p.id, unitNetMinor: priceIn(p.priceList, args.currency), quantity: i.quantity, category: p.category };
    }),
  });
  const lines = result.lines.map((l) => {
    const p = byId.get(l.key)!;
    const inStock = Math.max(p.inStock, 0);
    if (!l.available) problems.push(`${p.name} is not available in ${args.currency}`);
    else if (!p.allowSellingWhenOutOfStock && l.quantity > inStock) {
      problems.push(inStock === 0 ? `${p.name} is out of stock` : `Only ${inStock} of ${p.name} left`);
    }
    return {
      productId: p.id,
      name: p.name,
      category: p.category,
      quantity: l.quantity,
      unitPriceMinor: l.unitPriceMinor,
      lineAmountMinor: l.lineAmountMinor,
      discountMinor: l.discountMinor,
      available: l.available,
      backorderQuantity: p.allowSellingWhenOutOfStock ? Math.max(0, l.quantity - inStock) : 0,
    };
  });
  return { result, lines, problems };
}
