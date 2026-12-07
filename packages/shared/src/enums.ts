export const COUNTRIES = ['GB', 'IE'] as const;
export type Country = (typeof COUNTRIES)[number];

export const CURRENCIES = ['GBP', 'EUR'] as const;
export type Currency = (typeof CURRENCIES)[number];

export const CATEGORIES = ['furniture', 'electronics'] as const;
export type Category = (typeof CATEGORIES)[number];

export const TAXATION_TYPES = ['NET', 'GROSS'] as const;
export type TaxationType = (typeof TAXATION_TYPES)[number];

export const ORDER_STATUSES = ['pending_payment', 'confirmed', 'refunded', 'expired', 'cancelled'] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const PAYMENT_STATUSES = [
  'awaiting_payment',
  'failed',
  'paid',
  'refund_pending',
  'refunded',
  'expired',
  'cancelled',
] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const REFUND_REASONS = ['customer_return', 'not_shipped', 'faulty_item', 'other'] as const;
export type RefundReason = (typeof REFUND_REASONS)[number];

export const RESTOCK_STATUSES = ['pending_inspection', 'restocked', 'written_off'] as const;
export type RestockStatus = (typeof RESTOCK_STATUSES)[number];

export const COUPON_ORDER_STATUSES = ['held', 'redeemed', 'released'] as const;
export type CouponOrderStatus = (typeof COUPON_ORDER_STATUSES)[number];

export const NOTIFICATION_TYPES = ['order_confirmation', 'refund_confirmation'] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

export const NOTIFICATION_STATUSES = ['pending', 'sent', 'failed'] as const;
export type NotificationStatus = (typeof NOTIFICATION_STATUSES)[number];

export const ORDER_ACTIONS = ['pay', 'cancel', 'refund', 'restock'] as const;
export type OrderAction = (typeof ORDER_ACTIONS)[number];

export const MAX_LINE_QUANTITY = 99;
export const MAX_ORDER_LINES = 50;

/** Net prices in minor units, ex-VAT (the brief's PriceList). A missing currency means not sold in it (N/A). */
export interface PriceList {
  gbpMinor?: number | null;
  eurMinor?: number | null;
}

/** The price in a currency, or null when the price list has none. */
export function priceIn(priceList: PriceList, currency: Currency): number | null {
  return (currency === 'GBP' ? priceList.gbpMinor : priceList.eurMinor) ?? null;
}
