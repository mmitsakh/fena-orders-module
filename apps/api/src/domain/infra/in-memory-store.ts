import { randomUUID } from 'node:crypto';
import type { AddressInput, CouponOrderStatus, NotificationStatus, RestockStatus } from '@fena/shared';
import {
  BasketRepo,
  CatalogRepo,
  CouponRepo,
  CustomerRepo,
  NotificationRepo,
  OrderRepo,
  OutboxRepo,
  PaymentRepo,
  RefundRepo,
  Repos,
  Store,
  UniqueViolationError,
} from '../ports';
import type {
  AddressRec,
  BasketRec,
  CouponOrderRec,
  CouponRec,
  CustomerRec,
  DeliveryMethodRec,
  NotificationRec,
  OrderCouponRec,
  OrderEventRec,
  OrderLineRec,
  OrderRec,
  OutboxRec,
  PaymentAttemptRec,
  ProductRec,
  RefundRec,
  SettingsRec,
  TaxProfileRec,
} from '../types';
import { EMPTY_BASKET_DETAILS } from '../types';

/**
 * In-memory implementation of the repository ports, used by the Jest tests.
 *
 * Each method body runs synchronously, so every guarded update is atomic, like a
 * single UPDATE ... WHERE in Postgres. Awaits between calls let concurrent
 * "transactions" interleave, which is what the race tests rely on.
 * transaction() keeps an undo journal and rolls back on error. There is no isolation
 * (other transactions see uncommitted writes); the tests only depend on atomicity.
 */
export interface InMemoryData {
  customers: CustomerRec[];
  addresses: AddressRec[];
  products: ProductRec[];
  taxProfiles: TaxProfileRec[];
  deliveryMethods: DeliveryMethodRec[];
  settings: SettingsRec;
  coupons: CouponRec[];
}

type Undo = () => void;

export class InMemoryDb {
  customers = new Map<string, CustomerRec>();
  addresses = new Map<string, AddressRec>();
  products = new Map<string, ProductRec>();
  taxProfiles: TaxProfileRec[] = [];
  deliveryMethods: DeliveryMethodRec[] = [];
  settings: SettingsRec = { maxCouponsPerOrder: 1 };
  coupons = new Map<string, CouponRec>();
  couponOrders: CouponOrderRec[] = [];
  baskets = new Map<string, BasketRec>();
  orders = new Map<string, OrderRec>();
  orderLines = new Map<string, OrderLineRec[]>();
  orderCoupons = new Map<string, OrderCouponRec[]>();
  events: OrderEventRec[] = [];
  payments: PaymentAttemptRec[] = [];
  refunds = new Map<string, RefundRec>();
  notifications = new Map<string, NotificationRec>();
  outbox: OutboxRec[] = [];
  /** Rows locked by an open claimUnpublished() transaction (simulates FOR UPDATE SKIP LOCKED). */
  lockedOutbox = new Set<string>();
  seq = 0;
  /** Lets tests make a "commit" fail on purpose. */
  failNextCommit = false;

  constructor(
    data?: Partial<InMemoryData>,
    private readonly clock: () => Date = () => new Date(),
  ) {
    for (const c of data?.customers ?? []) this.customers.set(c.id, { ...c });
    for (const a of data?.addresses ?? []) this.addresses.set(a.id, { ...a });
    for (const p of data?.products ?? []) this.products.set(p.id, { ...p });
    for (const c of data?.coupons ?? []) this.coupons.set(c.id, { ...c });
    this.taxProfiles = (data?.taxProfiles ?? []).map((t) => ({ ...t }));
    this.deliveryMethods = (data?.deliveryMethods ?? []).map((d) => ({ ...d }));
    if (data?.settings) this.settings = { ...data.settings };
  }

  now() {
    return this.clock();
  }
}

const clone = <T>(v: T): T => structuredClone(v);

export class InMemoryStore implements Store {
  constructor(readonly db: InMemoryDb) {}

  private readonly root = buildRepos(this.db, null);
  customers = this.root.customers;
  catalog = this.root.catalog;
  coupons = this.root.coupons;
  baskets = this.root.baskets;
  orders = this.root.orders;
  payments = this.root.payments;
  refunds = this.root.refunds;
  notifications = this.root.notifications;
  outbox = this.root.outbox;

  async transaction<T>(fn: (tx: Repos) => Promise<T>): Promise<T> {
    const journal: Undo[] = [];
    const locks = new Set<string>();
    const tx = buildRepos(this.db, journal, locks);
    try {
      const result = await fn(tx);
      if (this.db.failNextCommit) {
        this.db.failNextCommit = false;
        throw new Error('simulated commit failure');
      }
      return result;
    } catch (err) {
      for (const undo of journal.reverse()) undo();
      throw err;
    } finally {
      for (const id of locks) this.db.lockedOutbox.delete(id);
    }
  }
}

function buildRepos(db: InMemoryDb, journal: Undo[] | null, locks?: Set<string>): Repos {
  const record = (undo: Undo) => journal?.push(undo);
  /** Mutates fields of a record in place and journals the previous values. */
  const patch = <T extends object>(target: T, changes: Partial<T>) => {
    const before: Partial<T> = {};
    for (const k of Object.keys(changes) as (keyof T)[]) before[k] = target[k];
    Object.assign(target, changes);
    record(() => Object.assign(target, before));
  };

  const customers: CustomerRepo = {
    async findById(id) {
      const c = db.customers.get(id);
      return c ? clone(c) : null;
    },
    async findByEmail(email) {
      const c = [...db.customers.values()].find((x) => x.email === email);
      return c ? clone(c) : null;
    },
    async listAddresses(customerId) {
      return [...db.addresses.values()].filter((a) => a.customerId === customerId).map(clone);
    },
    async createAddress(customerId, input: AddressInput, isBilling) {
      const rec: AddressRec = { ...input, line2: input.line2 ?? null, id: randomUUID(), customerId, isBilling };
      db.addresses.set(rec.id, rec);
      record(() => db.addresses.delete(rec.id));
      return clone(rec);
    },
    async incrementCompleted(id) {
      const c = db.customers.get(id)!;
      c.completedOrdersCount += 1;
      record(() => (c.completedOrdersCount -= 1));
    },
    async incrementAbandoned(id) {
      const c = db.customers.get(id)!;
      c.abandonedOrdersCount += 1;
      record(() => (c.abandonedOrdersCount -= 1));
    },
  };

  const catalog: CatalogRepo = {
    async listProducts() {
      return [...db.products.values()].map(clone);
    },
    async findProducts(ids) {
      return ids.map((id) => db.products.get(id)).filter((p): p is ProductRec => !!p).map(clone);
    },
    async decrementStock(productId, qty) {
      const p = db.products.get(productId);
      if (!p || !(p.inStock >= qty || p.allowSellingWhenOutOfStock)) return null;
      p.inStock -= qty;
      record(() => (p.inStock += qty));
      return p.inStock;
    },
    async incrementStock(productId, qty) {
      const p = db.products.get(productId);
      if (!p) return;
      p.inStock += qty;
      record(() => (p.inStock -= qty));
    },
    async listTaxProfiles() {
      return db.taxProfiles.map(clone);
    },
    async getTaxProfile(country) {
      const t = db.taxProfiles.find((x) => x.country === country);
      return t ? clone(t) : null;
    },
    async listDeliveryMethods() {
      return [...db.deliveryMethods].sort((a, b) => a.sortOrder - b.sortOrder).map(clone);
    },
    async getDeliveryMethod(id) {
      const d = db.deliveryMethods.find((x) => x.id === id);
      return d ? clone(d) : null;
    },
    async getSettings() {
      return clone(db.settings);
    },
  };

  const coupons: CouponRepo = {
    async findByCodes(codes) {
      return [...db.coupons.values()].filter((c) => codes.includes(c.code)).map(clone);
    },
    async findByIds(ids) {
      return ids.map((id) => db.coupons.get(id)).filter((c): c is CouponRec => !!c).map(clone);
    },
    async listByOwner(customerId) {
      return [...db.coupons.values()]
        .filter((c) => c.ownerCustomerId === customerId)
        .sort((a, b) => a.code.localeCompare(b.code))
        .map(clone);
    },
    async deactivateSingleUse(couponId) {
      const c = db.coupons.get(couponId);
      if (!c || !c.isActive || c.isMultiUse) return false;
      patch(c, { isActive: false });
      return true;
    },
    async reactivateSingleUse(couponId) {
      const c = db.coupons.get(couponId);
      if (c && !c.isMultiUse) patch(c, { isActive: true });
    },
    async markExpired(now) {
      let n = 0;
      for (const c of db.coupons.values()) {
        if (!c.expired && c.endDate <= now) {
          patch(c, { expired: true });
          n++;
        }
      }
      return n;
    },
    async createCouponOrders(orderId, couponIds, status) {
      for (const couponId of couponIds) {
        if (db.couponOrders.some((x) => x.couponId === couponId && x.orderId === orderId)) {
          throw new UniqueViolationError('coupon_orders');
        }
        const row: CouponOrderRec = { couponId, orderId, status };
        db.couponOrders.push(row);
        record(() => db.couponOrders.splice(db.couponOrders.indexOf(row), 1));
      }
    },
    async transitionCouponOrders(orderId, from: CouponOrderStatus, to: CouponOrderStatus) {
      const changed: string[] = [];
      for (const row of db.couponOrders) {
        if (row.orderId === orderId && row.status === from) {
          patch(row, { status: to });
          changed.push(row.couponId);
        }
      }
      return changed;
    },
  };

  const baskets: BasketRepo = {
    async findById(id) {
      const b = db.baskets.get(id);
      return b ? clone(b) : null;
    },
    async findByCustomer(customerId) {
      const b = [...db.baskets.values()].find((x) => x.customerId === customerId);
      return b ? clone(b) : null;
    },
    async create(data) {
      if (data.customerId && [...db.baskets.values()].some((b) => b.customerId === data.customerId)) {
        throw new UniqueViolationError('baskets.customer_id');
      }
      const rec: BasketRec = { id: randomUUID(), ...data, items: [], details: { ...EMPTY_BASKET_DETAILS }, updatedAt: db.now() };
      db.baskets.set(rec.id, rec);
      record(() => db.baskets.delete(rec.id));
      return clone(rec);
    },
    async update(id, data) {
      const b = db.baskets.get(id)!;
      patch(b, { ...data, updatedAt: db.now() } as Partial<BasketRec>);
    },
    async setItem(basketId, productId, quantity) {
      const b = db.baskets.get(basketId)!;
      const before = clone(b.items);
      const existing = b.items.find((i) => i.productId === productId);
      if (quantity === 0) b.items = b.items.filter((i) => i.productId !== productId);
      else if (existing) existing.quantity = quantity;
      else b.items.push({ productId, quantity });
      record(() => (b.items = before));
    },
    async clearItems(basketId) {
      const b = db.baskets.get(basketId)!;
      const before = b.items;
      b.items = [];
      record(() => (b.items = before));
    },
    async delete(id) {
      const b = db.baskets.get(id);
      if (!b) return;
      db.baskets.delete(id);
      record(() => db.baskets.set(id, b));
    },
  };

  const withLines = (o: OrderRec) => ({
    ...clone(o),
    lines: clone(db.orderLines.get(o.id) ?? []),
    coupons: (db.orderCoupons.get(o.id) ?? []).map((c) => ({
      ...clone(c),
      status: db.couponOrders.find((x) => x.orderId === o.id && x.couponId === c.couponId)?.status ?? 'held',
    })),
  });

  const orders: OrderRepo = {
    async create(order, lines, couponRows) {
      const now = db.now();
      const rec: OrderRec = { ...clone(order), id: randomUUID(), seq: ++db.seq, createdAt: now, updatedAt: now };
      db.orders.set(rec.id, rec);
      db.orderLines.set(rec.id, clone(lines));
      db.orderCoupons.set(rec.id, clone(couponRows));
      record(() => {
        db.orders.delete(rec.id);
        db.orderLines.delete(rec.id);
        db.orderCoupons.delete(rec.id);
      });
      return clone(rec);
    },
    async findById(id) {
      const o = db.orders.get(id);
      return o ? withLines(o) : null;
    },
    async list(filter) {
      const all = [...db.orders.values()]
        .filter((o) => !filter.status || o.status === filter.status)
        .filter((o) => !filter.email || o.email.includes(filter.email))
        .filter((o) => !filter.customerId || o.customerId === filter.customerId)
        .sort((a, b) => b.seq - a.seq);
      const start = (filter.page - 1) * filter.pageSize;
      return { items: all.slice(start, start + filter.pageSize).map(clone), total: all.length };
    },
    async transition(id, spec) {
      const o = db.orders.get(id);
      if (!o) return false;
      if (o.status !== spec.from.status || !spec.from.paymentStatus.includes(o.paymentStatus)) return false;
      if (spec.notExpiredAt && !(o.expiresAt > spec.notExpiredAt)) return false;
      if (spec.expiredAt && !(o.expiresAt <= spec.expiredAt)) return false;
      patch(o, { status: spec.to.status, paymentStatus: spec.to.paymentStatus, updatedAt: db.now() });
      return true;
    },
    async findExpiredPendingIds(now, limit) {
      return [...db.orders.values()]
        .filter((o) => o.status === 'pending_payment' && o.expiresAt <= now)
        .slice(0, limit)
        .map((o) => o.id);
    },
    async addEvent(orderId, type, message, data) {
      const ev: OrderEventRec = { id: randomUUID(), orderId, type, message, data: data ?? null, createdAt: db.now() };
      db.events.push(ev);
      record(() => db.events.splice(db.events.indexOf(ev), 1));
    },
    async listEvents(orderId) {
      return db.events.filter((e) => e.orderId === orderId).map(clone);
    },
  };

  const payments: PaymentRepo = {
    async findByIdempotencyKey(key) {
      const p = db.payments.find((x) => x.idempotencyKey === key);
      return p ? clone(p) : null;
    },
    async create(data) {
      if (db.payments.some((x) => x.idempotencyKey === data.idempotencyKey)) {
        throw new UniqueViolationError('payment_attempts.idempotency_key');
      }
      const rec: PaymentAttemptRec = { ...data, id: randomUUID(), createdAt: db.now() };
      db.payments.push(rec);
      record(() => db.payments.splice(db.payments.indexOf(rec), 1));
      return clone(rec);
    },
    async listForOrder(orderId) {
      return db.payments.filter((p) => p.orderId === orderId).map(clone);
    },
  };

  const refunds: RefundRepo = {
    async create(data) {
      if (db.refunds.has(data.orderId)) throw new UniqueViolationError('refunds.order_id');
      const rec: RefundRec = { ...data, id: randomUUID(), providerRef: null, requestedAt: db.now(), completedAt: null };
      db.refunds.set(data.orderId, rec);
      record(() => db.refunds.delete(data.orderId));
      return clone(rec);
    },
    async findByOrder(orderId) {
      const r = db.refunds.get(orderId);
      return r ? clone(r) : null;
    },
    async complete(orderId, providerRef, completedAt, restockStatus) {
      patch(db.refunds.get(orderId)!, { providerRef, completedAt, restockStatus });
    },
    async transitionRestock(orderId, from: RestockStatus, to: RestockStatus) {
      const r = db.refunds.get(orderId);
      if (!r || r.restockStatus !== from) return false;
      patch(r, { restockStatus: to });
      return true;
    },
  };

  const notifications: NotificationRepo = {
    async create(data) {
      const rec: NotificationRec = {
        ...data,
        id: randomUUID(),
        status: 'pending',
        attempts: 0,
        lastError: null,
        sentAt: null,
        createdAt: db.now(),
      };
      db.notifications.set(rec.id, rec);
      record(() => db.notifications.delete(rec.id));
      return clone(rec);
    },
    async findById(id) {
      const n = db.notifications.get(id);
      return n ? clone(n) : null;
    },
    async listForOrder(orderId) {
      return [...db.notifications.values()].filter((n) => n.orderId === orderId).map(clone);
    },
    async update(id, data) {
      patch(db.notifications.get(id)!, data);
    },
    async transition(id, from: NotificationStatus, to: NotificationStatus) {
      const n = db.notifications.get(id);
      if (!n || n.status !== from) return false;
      patch(n, { status: to });
      return true;
    },
  };

  const outbox: OutboxRepo = {
    async add(type, payload, runAt) {
      const now = db.now();
      const rec: OutboxRec = { id: randomUUID(), type, payload: clone(payload), runAt: runAt ?? now, createdAt: now, publishedAt: null };
      db.outbox.push(rec);
      record(() => db.outbox.splice(db.outbox.indexOf(rec), 1));
      return clone(rec);
    },
    async claimUnpublished(limit) {
      const rows = db.outbox.filter((r) => !r.publishedAt && !db.lockedOutbox.has(r.id)).slice(0, limit);
      for (const r of rows) {
        db.lockedOutbox.add(r.id);
        locks?.add(r.id);
      }
      return rows.map(clone);
    },
    async markPublished(ids, at) {
      for (const r of db.outbox) if (ids.includes(r.id)) patch(r, { publishedAt: at });
    },
  };

  return { customers, catalog, coupons, baskets, orders, payments, refunds, notifications, outbox };
}
