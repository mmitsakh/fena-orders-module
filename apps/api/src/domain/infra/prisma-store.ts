import { Prisma, PrismaClient } from '@prisma/client';
import type { Country } from '@fena/shared';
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
  AddressSnapshot,
  BasketDetailsRec,
  DeliveryMethodRec,
  ProductRec,
  BasketRec,
  OrderRec,
  OrderWithLines,
  OutboxRec,
  PaymentAttemptRec,
} from '../types';
import { EMPTY_BASKET_DETAILS } from '../types';

type Db = PrismaClient | Prisma.TransactionClient;

function rethrowUnique(err: unknown, target: string): never {
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
    throw new UniqueViolationError(target);
  }
  throw err;
}

const toOrder = (o: Prisma.OrderGetPayload<object>): OrderRec => ({
  ...o,
  deliveryAddress: o.deliveryAddress as unknown as AddressSnapshot,
  billingAddress: o.billingAddress as unknown as AddressSnapshot,
});

type ProductRow = Prisma.ProductGetPayload<object>;
const toProduct = ({ priceListGbpMinor, priceListEurMinor, ...p }: ProductRow): ProductRec => ({
  ...p,
  priceList: { gbpMinor: priceListGbpMinor, eurMinor: priceListEurMinor },
});
const toDeliveryMethod = ({
  priceListGbpMinor,
  priceListEurMinor,
  ...d
}: Prisma.DeliveryMethodGetPayload<object>): DeliveryMethodRec => ({
  ...d,
  priceList: { gbpMinor: priceListGbpMinor, eurMinor: priceListEurMinor },
});

const basketInclude = { items: { orderBy: { createdAt: 'asc' as const } } };
const toBasket = (b: Prisma.BasketGetPayload<{ include: typeof basketInclude }>): BasketRec => ({
  id: b.id,
  customerId: b.customerId,
  currency: b.currency,
  country: b.country,
  details: { ...EMPTY_BASKET_DETAILS, ...((b.details as unknown as Partial<BasketDetailsRec> | null) ?? {}) },
  updatedAt: b.updatedAt,
  items: b.items.map((i) => ({ productId: i.productId, quantity: i.quantity })),
});

export function prismaRepos(db: Db): Repos {
  const customers: CustomerRepo = {
    findById: (id) => db.customer.findUnique({ where: { id } }),
    findByEmail: (email) => db.customer.findUnique({ where: { email } }),
    listAddresses: (customerId) => db.address.findMany({ where: { customerId }, orderBy: { createdAt: 'asc' } }),
    createAddress: (customerId, input, isBilling) =>
      db.address.create({ data: { ...input, line2: input.line2 ?? null, customerId, isBilling } }),
    async incrementCompleted(id) {
      await db.customer.update({ where: { id }, data: { completedOrdersCount: { increment: 1 } } });
    },
    async incrementAbandoned(id) {
      await db.customer.update({ where: { id }, data: { abandonedOrdersCount: { increment: 1 } } });
    },
  };

  const catalog: CatalogRepo = {
    listProducts: async () => (await db.product.findMany({ orderBy: [{ category: 'asc' }, { name: 'asc' }] })).map(toProduct),
    findProducts: async (ids) => (await db.product.findMany({ where: { id: { in: ids } } })).map(toProduct),
    async decrementStock(productId, qty) {
      const res = await db.product.updateMany({
        where: { id: productId, OR: [{ inStock: { gte: qty } }, { allowSellingWhenOutOfStock: true }] },
        data: { inStock: { decrement: qty } },
      });
      if (res.count !== 1) return null;
      // The row stays locked by this transaction, so the value read here is our own write.
      const p = await db.product.findUniqueOrThrow({ where: { id: productId }, select: { inStock: true } });
      return p.inStock;
    },
    async incrementStock(productId, qty) {
      await db.product.updateMany({ where: { id: productId }, data: { inStock: { increment: qty } } });
    },
    listTaxProfiles: () => db.taxProfile.findMany({ orderBy: { country: 'asc' } }),
    getTaxProfile: (country: Country) => db.taxProfile.findUnique({ where: { country } }),
    listDeliveryMethods: async () => (await db.deliveryMethod.findMany({ orderBy: { sortOrder: 'asc' } })).map(toDeliveryMethod),
    async getDeliveryMethod(id) {
      const d = await db.deliveryMethod.findUnique({ where: { id } });
      return d ? toDeliveryMethod(d) : null;
    },
    async getSettings() {
      const s = await db.storeSettings.findUnique({ where: { id: 1 } });
      return { maxCouponsPerOrder: s?.maxCouponsPerOrder ?? 1 };
    },
  };

  const coupons: CouponRepo = {
    findByCodes: (codes) => db.coupon.findMany({ where: { code: { in: codes } } }),
    findByIds: (ids) => db.coupon.findMany({ where: { id: { in: ids } } }),
    listByOwner: (customerId) => db.coupon.findMany({ where: { ownerCustomerId: customerId }, orderBy: { code: 'asc' } }),
    async deactivateSingleUse(couponId) {
      const res = await db.coupon.updateMany({
        where: { id: couponId, isActive: true, isMultiUse: false },
        data: { isActive: false },
      });
      return res.count === 1;
    },
    async reactivateSingleUse(couponId) {
      await db.coupon.updateMany({ where: { id: couponId, isMultiUse: false }, data: { isActive: true } });
    },
    async markExpired(now) {
      const res = await db.coupon.updateMany({ where: { expired: false, endDate: { lte: now } }, data: { expired: true } });
      return res.count;
    },
    async createCouponOrders(orderId, couponIds, status) {
      if (couponIds.length === 0) return;
      await db.couponOrder.createMany({ data: couponIds.map((couponId) => ({ couponId, orderId, status })) });
    },
    async transitionCouponOrders(orderId, from, to) {
      const rows = await db.couponOrder.findMany({ where: { orderId, status: from }, select: { id: true, couponId: true } });
      const changed: string[] = [];
      for (const r of rows) {
        const res = await db.couponOrder.updateMany({ where: { id: r.id, status: from }, data: { status: to } });
        if (res.count === 1) changed.push(r.couponId);
      }
      return changed;
    },
  };

  const baskets: BasketRepo = {
    async findById(id) {
      const b = await db.basket.findUnique({ where: { id }, include: basketInclude });
      return b ? toBasket(b) : null;
    },
    async findByCustomer(customerId) {
      const b = await db.basket.findUnique({ where: { customerId }, include: basketInclude });
      return b ? toBasket(b) : null;
    },
    async create(data) {
      try {
        return toBasket(await db.basket.create({ data, include: basketInclude }));
      } catch (err) {
        rethrowUnique(err, 'baskets.customer_id');
      }
    },
    async update(id, data) {
      const { details, ...rest } = data;
      await db.basket.update({
        where: { id },
        data: { ...rest, ...(details ? { details: details as unknown as Prisma.InputJsonObject } : {}) },
      });
    },
    async setItem(basketId, productId, quantity) {
      if (quantity === 0) {
        await db.basketItem.deleteMany({ where: { basketId, productId } });
      } else {
        await db.basketItem.upsert({
          where: { basketId_productId: { basketId, productId } },
          update: { quantity },
          create: { basketId, productId, quantity },
        });
      }
      await db.basket.update({ where: { id: basketId }, data: { updatedAt: new Date() } });
    },
    async clearItems(basketId) {
      await db.basketItem.deleteMany({ where: { basketId } });
    },
    async delete(id) {
      await db.basket.deleteMany({ where: { id } });
    },
  };

  const orders: OrderRepo = {
    async create(order, lines, couponRows) {
      const o = await db.order.create({
        data: {
          ...order,
          deliveryAddress: order.deliveryAddress as unknown as Prisma.InputJsonObject,
          billingAddress: order.billingAddress as unknown as Prisma.InputJsonObject,
          lines: { create: lines },
          coupons: { create: couponRows },
        },
      });
      return toOrder(o);
    },
    async findById(id): Promise<OrderWithLines | null> {
      const o = await db.order.findUnique({
        where: { id },
        include: { lines: true, coupons: true, couponOrders: true },
      });
      if (!o) return null;
      const { lines, coupons: oc, couponOrders, ...rest } = o;
      return {
        ...toOrder(rest),
        lines: lines.map(({ id: _id, orderId: _o, ...l }) => l),
        coupons: oc.map(({ id: _id, orderId: _o, ...c }) => ({
          ...c,
          status: couponOrders.find((x) => x.couponId === c.couponId)?.status ?? 'held',
        })),
      };
    },
    async list(filter) {
      const where: Prisma.OrderWhereInput = {
        ...(filter.status ? { status: filter.status } : {}),
        ...(filter.email ? { email: { contains: filter.email } } : {}),
        ...(filter.customerId ? { customerId: filter.customerId } : {}),
      };
      const [items, total] = await Promise.all([
        db.order.findMany({
          where,
          orderBy: { seq: 'desc' },
          skip: (filter.page - 1) * filter.pageSize,
          take: filter.pageSize,
        }),
        db.order.count({ where }),
      ]);
      return { items: items.map(toOrder), total };
    },
    async transition(id, spec) {
      const res = await db.order.updateMany({
        where: {
          id,
          status: spec.from.status,
          paymentStatus: { in: spec.from.paymentStatus },
          ...(spec.notExpiredAt ? { expiresAt: { gt: spec.notExpiredAt } } : {}),
          ...(spec.expiredAt ? { expiresAt: { lte: spec.expiredAt } } : {}),
        },
        data: { status: spec.to.status, paymentStatus: spec.to.paymentStatus },
      });
      return res.count === 1;
    },
    async findExpiredPendingIds(now, limit) {
      const rows = await db.order.findMany({
        where: { status: 'pending_payment', expiresAt: { lte: now } },
        select: { id: true },
        orderBy: { expiresAt: 'asc' },
        take: limit,
      });
      return rows.map((r) => r.id);
    },
    async addEvent(orderId, type, message, data) {
      await db.orderEvent.create({
        data: { orderId, type, message, data: (data ?? undefined) as Prisma.InputJsonValue | undefined },
      });
    },
    listEvents: (orderId) => db.orderEvent.findMany({ where: { orderId }, orderBy: { createdAt: 'asc' } }),
  };

  const payments: PaymentRepo = {
    findByIdempotencyKey: (key) => db.paymentAttempt.findUnique({ where: { idempotencyKey: key } }),
    async create(data) {
      try {
        return (await db.paymentAttempt.create({ data })) as PaymentAttemptRec;
      } catch (err) {
        rethrowUnique(err, 'payment_attempts.idempotency_key');
      }
    },
    listForOrder: (orderId) => db.paymentAttempt.findMany({ where: { orderId }, orderBy: { createdAt: 'asc' } }),
  };

  const refunds: RefundRepo = {
    async create(data) {
      try {
        return await db.refund.create({ data });
      } catch (err) {
        rethrowUnique(err, 'refunds.order_id');
      }
    },
    findByOrder: (orderId) => db.refund.findUnique({ where: { orderId } }),
    async complete(orderId, providerRef, completedAt, restockStatus) {
      await db.refund.update({ where: { orderId }, data: { providerRef, completedAt, restockStatus } });
    },
    async transitionRestock(orderId, from, to) {
      const res = await db.refund.updateMany({ where: { orderId, restockStatus: from }, data: { restockStatus: to } });
      return res.count === 1;
    },
  };

  const notifications: NotificationRepo = {
    create: (data) => db.notification.create({ data }),
    findById: (id) => db.notification.findUnique({ where: { id } }),
    listForOrder: (orderId) => db.notification.findMany({ where: { orderId }, orderBy: { createdAt: 'asc' } }),
    async update(id, data) {
      await db.notification.update({ where: { id }, data });
    },
    async transition(id, from, to) {
      const res = await db.notification.updateMany({ where: { id, status: from }, data: { status: to } });
      return res.count === 1;
    },
  };

  const outbox: OutboxRepo = {
    async add(type, payload, runAt) {
      const row = await db.outboxEvent.create({
        data: { type, payload: payload as Prisma.InputJsonObject, ...(runAt ? { runAt } : {}) },
      });
      return row as OutboxRec;
    },
    async claimUnpublished(limit) {
      const rows = await db.$queryRaw<
        { id: string; type: string; payload: Record<string, unknown>; run_at: Date; created_at: Date }[]
      >`SELECT id, type, payload, run_at, created_at
          FROM outbox_events
         WHERE published_at IS NULL
         ORDER BY created_at
         LIMIT ${limit}
         FOR UPDATE SKIP LOCKED`;
      return rows.map((r) => ({
        id: r.id,
        type: r.type,
        payload: r.payload,
        runAt: r.run_at,
        createdAt: r.created_at,
        publishedAt: null,
      }));
    },
    async markPublished(ids, at) {
      if (ids.length) await db.outboxEvent.updateMany({ where: { id: { in: ids } }, data: { publishedAt: at } });
    },
  };

  return { customers, catalog, coupons, baskets, orders, payments, refunds, notifications, outbox };
}

export class PrismaStore implements Store {
  readonly customers: Repos['customers'];
  readonly catalog: Repos['catalog'];
  readonly coupons: Repos['coupons'];
  readonly baskets: Repos['baskets'];
  readonly orders: Repos['orders'];
  readonly payments: Repos['payments'];
  readonly refunds: Repos['refunds'];
  readonly notifications: Repos['notifications'];
  readonly outbox: Repos['outbox'];

  constructor(private readonly prisma: PrismaClient) {
    const r = prismaRepos(prisma);
    this.customers = r.customers;
    this.catalog = r.catalog;
    this.coupons = r.coupons;
    this.baskets = r.baskets;
    this.orders = r.orders;
    this.payments = r.payments;
    this.refunds = r.refunds;
    this.notifications = r.notifications;
    this.outbox = r.outbox;
  }

  transaction<T>(fn: (tx: Repos) => Promise<T>): Promise<T> {
    return this.prisma.$transaction((tx) => fn(prismaRepos(tx)), { timeout: 15_000 });
  }
}
