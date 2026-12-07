import type {
  Category,
  CouponOrderStatus,
  Country,
  Currency,
  NotificationStatus,
  NotificationType,
  OrderAction,
  PriceList,
  OrderStatus,
  PaymentStatus,
  RefundReason,
  RestockStatus,
  TaxationType,
} from './enums';
import type { CouponDiscount, PriceTotals } from './pricing';
import type { AddressChoice } from './schemas';

/** Response shapes shared by the API and the web app. Dates are ISO strings. */

export interface AddressDto {
  id?: string;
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

export interface CustomerDto {
  id: string;
  name: string;
  email: string;
  /** Default delivery country: sets the shop/basket country at sign-in. Checkout tax follows the delivery address. */
  deliveryCountry: Country;
  /** Default order currency: sets the shop/basket currency at sign-in. */
  orderCurrency: Currency;
  completedOrdersCount: number;
  abandonedOrdersCount: number;
  /** Coupons owned by this customer. */
  discountCoupons: DiscountCouponDto[];
  addresses: AddressDto[];
}

export interface DiscountCouponDto {
  code: string;
  expired: boolean;
  discountPercentage: number;
  category: Category | null;
}

export interface SignInResponse {
  token: string;
  customer: CustomerDto;
  basketId: string | null;
}

export interface ProductDto {
  id: string;
  name: string;
  shortDescription: string;
  category: Category | null;
  /** Units available to sell; negative when backordered (allowSellingWhenOutOfStock). */
  inStock: number;
  allowSellingWhenOutOfStock: boolean;
  priceList: PriceList;
  /** Net price in the requested currency; null = N/A. */
  priceMinor: number | null;
  /** inStock > 0 or selling when out of stock is allowed. */
  purchasable: boolean;
}

export interface TaxProfileDto {
  country: Country;
  rateBps: number;
  taxationType: TaxationType;
}

export interface DeliveryMethodDto {
  id: string;
  name: string;
  priceList: { gbpMinor: number; eurMinor: number };
  /** Net price in the requested currency, when GET /delivery-methods is called with ?currency=. */
  priceMinor?: number;
}

export interface StoreConfigDto {
  countries: Country[];
  currencies: Currency[];
  taxProfiles: TaxProfileDto[];
  deliveryMethods: DeliveryMethodDto[];
  maxCouponsPerOrder: number;
}

export interface PricedLineDto {
  productId: string;
  name: string;
  category: Category | null;
  quantity: number;
  unitPriceMinor: number | null;
  lineAmountMinor: number | null;
  discountMinor: number;
  available: boolean;
  /** Units that will be (or were) sold beyond available stock. */
  backorderQuantity: number;
}

export interface BasketDto {
  id: string;
  customerId: string | null;
  currency: Currency;
  country: Country;
  taxationType: TaxationType;
  taxRateBps: number;
  lines: PricedLineDto[];
  available: boolean;
  totals: PriceTotals | null;
  itemCount: number;
  /** Checkout details saved with PATCH /baskets/:id/details (signed-in customers only). */
  details: BasketDetailsDto;
}

export interface BasketDetailsDto {
  delivery: AddressChoice | null;
  billing: AddressChoice | null;
  deliveryMethodId: string | null;
}

export interface CouponResultDto {
  code: string;
  accepted: boolean;
  error?: string;
  discountMinor?: number;
}

export interface QuoteDto {
  basketId: string;
  currency: Currency;
  deliveryCountry: Country;
  taxationType: TaxationType;
  taxRateBps: number;
  deliveryMethodId: string;
  lines: PricedLineDto[];
  coupons: CouponResultDto[];
  couponDiscounts: CouponDiscount[];
  available: boolean;
  totals: PriceTotals | null;
  canPlaceOrder: boolean;
  problems: string[];
}

export interface OrderLineDto {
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

export interface OrderCouponDto {
  code: string;
  discountPercentage: number;
  category: Category | null;
  discountMinor: number;
  status: CouponOrderStatus;
}

export interface OrderEventDto {
  id: string;
  type: string;
  message: string;
  createdAt: string;
}

export interface NotificationDto {
  id: string;
  type: NotificationType;
  to: string;
  status: NotificationStatus;
  attempts: number;
  lastError: string | null;
  sentAt: string | null;
  createdAt: string;
}

export interface PaymentAttemptDto {
  id: string;
  outcome: 'succeeded' | 'failed' | 'voided';
  providerRef: string;
  createdAt: string;
}

export interface RefundDto {
  reason: RefundReason;
  note: string | null;
  restockStatus: RestockStatus;
  providerRef: string | null;
  requestedAt: string;
  completedAt: string | null;
}

export interface OrderSummaryDto {
  id: string;
  number: string;
  email: string;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  currency: Currency;
  totalMinor: number;
  createdAt: string;
  expiresAt: string;
}

export interface OrderDto extends OrderSummaryDto {
  customerId: string;
  deliveryCountry: Country;
  taxRateBps: number;
  taxationType: TaxationType;
  deliveryMethodId: string;
  deliveryMethodName: string;
  subtotalMinor: number;
  discountMinor: number;
  shippingMinor: number;
  taxMinor: number;
  deliveryAddress: AddressDto;
  billingAddress: AddressDto;
  lines: OrderLineDto[];
  coupons: OrderCouponDto[];
  allowedActions: OrderAction[];
  serverTime: string;
}

export interface AdminOrderDto extends OrderDto {
  events: OrderEventDto[];
  notifications: NotificationDto[];
  payments: PaymentAttemptDto[];
  refund: RefundDto | null;
}

export interface Paginated<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface ApiErrorBody {
  statusCode: number;
  code: string;
  message: string;
  requestId?: string;
  details?: unknown;
}
