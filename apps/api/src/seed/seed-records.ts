/**
 * Turns seed data in the brief's format (section 6: customers with discountCoupons, products with
 * inStock and priceList) into database records. Pure, so it is unit-tested without a database.
 */
import type { Category, Country, Currency, TaxationType } from '@fena/shared';

/** The brief's DiscountCoupon, plus optional extensions. */
export interface SeedCoupon {
  code: string;
  expired?: boolean;
  discountPercentage: number;
  category: Category | null;
  isMultiUse?: boolean;
  isActive?: boolean;
  /** "+365d", "-1d", "+15m" relative to seeding time, or an ISO date. */
  start?: string;
  end?: string;
}

export interface SeedAddress {
  id: string;
  firstName: string;
  lastName: string;
  line1: string;
  line2?: string | null;
  city: string;
  postcode: string;
  country: Country;
  phone: string;
  isBilling?: boolean;
}

/** The brief's customer, plus optional saved addresses. */
export interface SeedCustomer {
  id: string;
  name: string;
  email: string;
  deliveryCountry: Country;
  orderCurrency: Currency;
  completedOrdersCount?: number;
  abandonedOrdersCount?: number;
  discountCoupons?: SeedCoupon[];
  addresses?: SeedAddress[];
}

/** The brief's product. */
export interface SeedProduct {
  id: string;
  name: string;
  shortDescription: string;
  inStock: number;
  allowSellingWhenOutOfStock: boolean;
  category: Category | null;
  priceList: { gbpMinor?: number | null; eurMinor?: number | null };
}

export interface SeedData {
  settings?: { maxCouponsPerOrder: number };
  taxProfiles?: { country: Country; rateBps: number; taxationType: TaxationType }[];
  deliveryMethods?: { id: string; name: string; priceList: { gbpMinor: number; eurMinor: number }; sortOrder?: number }[];
  customers: SeedCustomer[];
  products: SeedProduct[];
  /** Shop-wide coupons (no owner). */
  coupons?: SeedCoupon[];
}

/** "+365d", "-1d", "+15m" relative to now, or an ISO date. */
export function relativeDate(spec: string, now = new Date()): Date {
  const m = /^([+-])(\d+)([dhm])$/.exec(spec);
  if (!m) {
    const d = new Date(spec);
    if (Number.isNaN(d.getTime())) throw new Error(`Bad date "${spec}": use +30d, -1h, +15m or an ISO date`);
    return d;
  }
  const unitMs = { d: 86_400_000, h: 3_600_000, m: 60_000 }[m[3] as 'd' | 'h' | 'm'];
  return new Date(now.getTime() + (m[1] === '-' ? -1 : 1) * Number(m[2]) * unitMs);
}

function couponRecord(c: SeedCoupon, ownerCustomerId: string | null, now: Date) {
  const expired = c.expired ?? false;
  // Without dates, a coupon marked expired ended yesterday; otherwise it is valid for a year.
  const startDate = relativeDate(c.start ?? (expired ? '-30d' : '-0d'), now);
  const endDate = relativeDate(c.end ?? (expired ? '-1d' : '+365d'), now);
  return {
    code: c.code.trim().toUpperCase(),
    ownerCustomerId,
    discountPercentage: c.discountPercentage,
    category: c.category ?? null,
    // Owned coupons default to single use; shop-wide ones to multi use.
    isMultiUse: c.isMultiUse ?? ownerCustomerId === null,
    isActive: c.isActive ?? true,
    startDate,
    endDate,
    expired: expired || endDate <= now,
  };
}

export function toSeedRecords(data: SeedData, now = new Date()) {
  const customers = data.customers.map((c) => ({
    id: c.id,
    name: c.name,
    email: c.email.trim().toLowerCase(),
    deliveryCountry: c.deliveryCountry,
    orderCurrency: c.orderCurrency,
    completedOrdersCount: c.completedOrdersCount ?? 0,
    abandonedOrdersCount: c.abandonedOrdersCount ?? 0,
  }));
  const addresses = data.customers.flatMap((c) =>
    (c.addresses ?? []).map((a) => ({ ...a, line2: a.line2 ?? null, isBilling: a.isBilling ?? false, customerId: c.id })),
  );
  const products = data.products.map((p) => ({
    id: p.id,
    name: p.name,
    shortDescription: p.shortDescription,
    category: p.category ?? null,
    inStock: p.inStock,
    allowSellingWhenOutOfStock: p.allowSellingWhenOutOfStock,
    priceListGbpMinor: p.priceList.gbpMinor ?? null,
    priceListEurMinor: p.priceList.eurMinor ?? null,
  }));
  const coupons = [
    ...(data.coupons ?? []).map((c) => couponRecord(c, null, now)),
    ...data.customers.flatMap((c) => (c.discountCoupons ?? []).map((k) => couponRecord(k, c.id, now))),
  ];
  const deliveryMethods = (data.deliveryMethods ?? []).map((d, i) => ({
    id: d.id,
    name: d.name,
    priceListGbpMinor: d.priceList.gbpMinor,
    priceListEurMinor: d.priceList.eurMinor,
    sortOrder: d.sortOrder ?? i + 1,
  }));
  return {
    settings: data.settings ?? { maxCouponsPerOrder: 1 },
    taxProfiles: data.taxProfiles ?? [],
    deliveryMethods,
    customers,
    addresses,
    products,
    coupons,
  };
}
