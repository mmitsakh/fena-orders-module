import type {
  AddressChoice,
  AddressInput,
  Category,
  CouponOrderStatus,
  Country,
  Currency,
  NotificationStatus,
  PriceList,
  NotificationType,
  OrderStatus,
  PaymentStatus,
  RefundReason,
  RestockStatus,
  TaxationType,
} from '@fena/shared';

/** Persistence-agnostic records used by the domain services. */

export interface CustomerRec {
  id: string;
  name: string;
  email: string;
  deliveryCountry: Country;
  orderCurrency: Currency;
  completedOrdersCount: number;
  abandonedOrdersCount: number;
}

export interface AddressRec extends AddressInput {
  id: string;
  customerId: string;
  line2: string | null;
  isBilling: boolean;
}

export type AddressSnapshot = Omit<AddressRec, 'id' | 'customerId' | 'isBilling'>;

export interface ProductRec {
  id: string;
  name: string;
  shortDescription: string;
  category: Category | null;
  /** Available to sell. May go negative when allowSellingWhenOutOfStock (backorder). */
  inStock: number;
  allowSellingWhenOutOfStock: boolean;
  priceList: PriceList;
}

export interface TaxProfileRec {
  country: Country;
  rateBps: number;
  taxationType: TaxationType;
}

export interface DeliveryMethodRec {
  id: string;
  name: string;
  priceList: { gbpMinor: number; eurMinor: number };
  sortOrder: number;
}

export interface SettingsRec {
  maxCouponsPerOrder: number;
}

export interface CouponRec {
  id: string;
  code: string;
  ownerCustomerId: string | null;
  discountPercentage: number;
  category: Category | null;
  isMultiUse: boolean;
  isActive: boolean;
  startDate: Date;
  endDate: Date;
  expired: boolean;
}

export interface BasketItemRec {
  productId: string;
  quantity: number;
}

export interface BasketRec {
  id: string;
  customerId: string | null;
  currency: Currency;
  country: Country;
  items: BasketItemRec[];
  details: BasketDetailsRec;
  updatedAt: Date;
}

/** Checkout choices saved on a basket; resolved and validated again at checkout. */
export interface BasketDetailsRec {
  delivery: AddressChoice | null;
  billing: AddressChoice | null;
  deliveryMethodId: string | null;
}

export const EMPTY_BASKET_DETAILS: BasketDetailsRec = { delivery: null, billing: null, deliveryMethodId: null };

export interface OrderLineRec {
  productId: string;
  name: string;
  category: Category | null;
  quantity: number;
  unitNetMinor: number;
  unitPriceMinor: number;
  lineAmountMinor: number;
  discountMinor: number;
  backorderQuantity: number;
}

export interface OrderCouponRec {
  couponId: string;
  code: string;
  discountPercentage: number;
  category: Category | null;
  discountMinor: number;
}

export interface CouponOrderRec {
  couponId: string;
  orderId: string;
  status: CouponOrderStatus;
}

export interface OrderRec {
  id: string;
  seq: number;
  customerId: string;
  email: string;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  currency: Currency;
  deliveryCountry: Country;
  taxRateBps: number;
  taxationType: TaxationType;
  deliveryMethodId: string;
  deliveryMethodName: string;
  shippingNetMinor: number;
  subtotalMinor: number;
  discountMinor: number;
  shippingMinor: number;
  taxMinor: number;
  totalMinor: number;
  deliveryAddress: AddressSnapshot;
  billingAddress: AddressSnapshot;
  expiresAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

export interface OrderWithLines extends OrderRec {
  lines: OrderLineRec[];
  coupons: (OrderCouponRec & { status: CouponOrderStatus })[];
}

export type NewOrder = Omit<OrderRec, 'id' | 'seq' | 'createdAt' | 'updatedAt'>;

export interface OrderEventRec {
  id: string;
  orderId: string;
  type: string;
  message: string;
  data: unknown;
  createdAt: Date;
}

export type PaymentOutcome = 'succeeded' | 'failed' | 'voided';

export interface PaymentAttemptRec {
  id: string;
  orderId: string;
  idempotencyKey: string;
  outcome: PaymentOutcome;
  providerRef: string;
  createdAt: Date;
}

export interface RefundRec {
  id: string;
  orderId: string;
  reason: RefundReason;
  note: string | null;
  restockStatus: RestockStatus;
  providerRef: string | null;
  requestedAt: Date;
  completedAt: Date | null;
}

export interface NotificationRec {
  id: string;
  orderId: string;
  type: NotificationType;
  to: string;
  status: NotificationStatus;
  attempts: number;
  lastError: string | null;
  sentAt: Date | null;
  createdAt: Date;
}

export interface OutboxRec {
  id: string;
  type: string;
  payload: Record<string, unknown>;
  runAt: Date;
  createdAt: Date;
  publishedAt: Date | null;
}

export interface OrderListFilter {
  status?: OrderStatus;
  email?: string;
  customerId?: string;
  page: number;
  pageSize: number;
}

export interface TransitionSpec {
  from: { status: OrderStatus; paymentStatus: PaymentStatus[] };
  to: { status: OrderStatus; paymentStatus: PaymentStatus };
  /** Only when expiresAt > this instant. */
  notExpiredAt?: Date;
  /** Only when expiresAt <= this instant. */
  expiredAt?: Date;
}
