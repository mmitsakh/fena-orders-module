import type { AddressInput, Country, CouponOrderStatus, Currency, NotificationStatus, RestockStatus } from '@fena/shared';
import type {
  AddressRec,
  BasketItemRec,
  BasketDetailsRec,
  BasketRec,
  CouponRec,
  CustomerRec,
  DeliveryMethodRec,
  NewOrder,
  NotificationRec,
  OrderCouponRec,
  OrderEventRec,
  OrderLineRec,
  OrderListFilter,
  OrderRec,
  OrderWithLines,
  OutboxRec,
  PaymentAttemptRec,
  ProductRec,
  RefundRec,
  SettingsRec,
  TaxProfileRec,
  TransitionSpec,
} from './types';

/**
 * Repository ports. Implemented by PrismaStore (production) and InMemoryStore (tests).
 * Every "guarded" method is a single conditional update (UPDATE ... WHERE <expected state>)
 * and reports whether it changed a row, so callers never read-then-write.
 */
export interface CustomerRepo {
  findById(id: string): Promise<CustomerRec | null>;
  findByEmail(normalisedEmail: string): Promise<CustomerRec | null>;
  listAddresses(customerId: string): Promise<AddressRec[]>;
  createAddress(customerId: string, input: AddressInput, isBilling: boolean): Promise<AddressRec>;
  incrementCompleted(id: string): Promise<void>;
  incrementAbandoned(id: string): Promise<void>;
}

export interface CatalogRepo {
  listProducts(): Promise<ProductRec[]>;
  findProducts(ids: string[]): Promise<ProductRec[]>;
  /** Guarded: inStock >= qty OR allowSellingWhenOutOfStock. Returns inStock after the update, or null if refused. */
  decrementStock(productId: string, qty: number): Promise<number | null>;
  incrementStock(productId: string, qty: number): Promise<void>;
  listTaxProfiles(): Promise<TaxProfileRec[]>;
  getTaxProfile(country: Country): Promise<TaxProfileRec | null>;
  listDeliveryMethods(): Promise<DeliveryMethodRec[]>;
  getDeliveryMethod(id: string): Promise<DeliveryMethodRec | null>;
  getSettings(): Promise<SettingsRec>;
}

export interface CouponRepo {
  findByCodes(upperCodes: string[]): Promise<CouponRec[]>;
  findByIds(ids: string[]): Promise<CouponRec[]>;
  /** Coupons owned by a customer (the brief's customer.discountCoupons). */
  listByOwner(customerId: string): Promise<CouponRec[]>;
  /** Guarded: only an active single-use coupon is deactivated. */
  deactivateSingleUse(couponId: string): Promise<boolean>;
  reactivateSingleUse(couponId: string): Promise<void>;
  /** Sets expired = true where endDate <= now. Returns affected count. */
  markExpired(now: Date): Promise<number>;
  createCouponOrders(orderId: string, couponIds: string[], status: CouponOrderStatus): Promise<void>;
  /** Guarded status change of an order's coupon references; returns the coupon ids changed. */
  transitionCouponOrders(orderId: string, from: CouponOrderStatus, to: CouponOrderStatus): Promise<string[]>;
}

export interface BasketRepo {
  findById(id: string): Promise<BasketRec | null>;
  findByCustomer(customerId: string): Promise<BasketRec | null>;
  create(data: { customerId: string | null; currency: Currency; country: Country }): Promise<BasketRec>;
  update(
    id: string,
    data: { currency?: Currency; country?: Country; customerId?: string; details?: BasketDetailsRec },
  ): Promise<void>;
  /** quantity 0 deletes the line. */
  setItem(basketId: string, productId: string, quantity: number): Promise<void>;
  clearItems(basketId: string): Promise<void>;
  delete(id: string): Promise<void>;
}

export interface OrderRepo {
  create(order: NewOrder, lines: OrderLineRec[], coupons: OrderCouponRec[]): Promise<OrderRec>;
  findById(id: string): Promise<OrderWithLines | null>;
  list(filter: OrderListFilter): Promise<{ items: OrderRec[]; total: number }>;
  /** Guarded state transition; true when exactly one row changed. */
  transition(id: string, spec: TransitionSpec): Promise<boolean>;
  findExpiredPendingIds(now: Date, limit: number): Promise<string[]>;
  addEvent(orderId: string, type: string, message: string, data?: unknown): Promise<void>;
  listEvents(orderId: string): Promise<OrderEventRec[]>;
}

export class UniqueViolationError extends Error {
  constructor(public readonly target: string) {
    super(`unique violation on ${target}`);
  }
}

export interface PaymentRepo {
  findByIdempotencyKey(key: string): Promise<PaymentAttemptRec | null>;
  /** Throws UniqueViolationError when the idempotency key already exists. */
  create(data: Omit<PaymentAttemptRec, 'id' | 'createdAt'>): Promise<PaymentAttemptRec>;
  listForOrder(orderId: string): Promise<PaymentAttemptRec[]>;
}

export interface RefundRepo {
  /** Throws UniqueViolationError when the order already has a refund. */
  create(data: Omit<RefundRec, 'id' | 'requestedAt' | 'completedAt' | 'providerRef'>): Promise<RefundRec>;
  findByOrder(orderId: string): Promise<RefundRec | null>;
  complete(orderId: string, providerRef: string, completedAt: Date, restockStatus: RestockStatus): Promise<void>;
  /** Guarded restock status change. */
  transitionRestock(orderId: string, from: RestockStatus, to: RestockStatus): Promise<boolean>;
}

export interface NotificationRepo {
  create(data: Pick<NotificationRec, 'orderId' | 'type' | 'to'>): Promise<NotificationRec>;
  findById(id: string): Promise<NotificationRec | null>;
  listForOrder(orderId: string): Promise<NotificationRec[]>;
  update(id: string, data: Partial<Pick<NotificationRec, 'status' | 'attempts' | 'lastError' | 'sentAt'>>): Promise<void>;
  /** Guarded status change. */
  transition(id: string, from: NotificationStatus, to: NotificationStatus): Promise<boolean>;
}

export interface OutboxRepo {
  add(type: string, payload: Record<string, unknown>, runAt?: Date): Promise<OutboxRec>;
  /** Locks unpublished rows (FOR UPDATE SKIP LOCKED); call inside a transaction. */
  claimUnpublished(limit: number): Promise<OutboxRec[]>;
  markPublished(ids: string[], at: Date): Promise<void>;
}

export interface Repos {
  customers: CustomerRepo;
  catalog: CatalogRepo;
  coupons: CouponRepo;
  baskets: BasketRepo;
  orders: OrderRepo;
  payments: PaymentRepo;
  refunds: RefundRepo;
  notifications: NotificationRepo;
  outbox: OutboxRepo;
}

export interface Store extends Repos {
  /** All-or-nothing unit of work. */
  transaction<T>(fn: (tx: Repos) => Promise<T>): Promise<T>;
}

export interface Clock {
  now(): Date;
}

export const systemClock: Clock = { now: () => new Date() };

export interface ChargeRequest {
  idempotencyKey: string;
  amountMinor: number;
  currency: Currency;
  /** Simulated: the shopper picks the outcome. */
  simulate: 'success' | 'failure';
}

export interface PaymentProvider {
  charge(req: ChargeRequest): Promise<{ succeeded: boolean; providerRef: string; declineReason?: string }>;
  refund(req: { idempotencyKey: string; chargeRef: string; amountMinor: number; currency: Currency }): Promise<{ providerRef: string }>;
}

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export interface Mailer {
  send(message: EmailMessage): Promise<void>;
}

export interface JobPublisher {
  publish(job: { id: string; type: string; payload: Record<string, unknown>; delayMs: number }): Promise<void>;
}
