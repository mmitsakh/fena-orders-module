import {
  formatOrderNumber,
  type AddressDto,
  type AdminOrderDto,
  type CustomerDto,
  type NotificationDto,
  type OrderAction,
  type OrderDto,
  type OrderSummaryDto,
  type PaymentAttemptDto,
  type RefundDto,
} from '@fena/shared';
import type {
  AddressRec,
  CouponRec,
  CustomerRec,
  NotificationRec,
  OrderEventRec,
  OrderRec,
  OrderWithLines,
  PaymentAttemptRec,
  RefundRec,
} from './types';

export function toAddressDto(a: AddressRec): AddressDto {
  return {
    id: a.id,
    firstName: a.firstName,
    lastName: a.lastName,
    line1: a.line1,
    line2: a.line2,
    city: a.city,
    postcode: a.postcode,
    country: a.country,
    phone: a.phone,
    isBilling: a.isBilling,
  };
}

export function toCustomerDto(c: CustomerRec, addresses: AddressRec[], coupons: CouponRec[]): CustomerDto {
  return {
    id: c.id,
    name: c.name,
    email: c.email,
    deliveryCountry: c.deliveryCountry,
    orderCurrency: c.orderCurrency,
    completedOrdersCount: c.completedOrdersCount,
    abandonedOrdersCount: c.abandonedOrdersCount,
    discountCoupons: coupons.map((k) => ({
      code: k.code,
      expired: k.expired,
      discountPercentage: k.discountPercentage,
      category: k.category,
    })),
    addresses: addresses.map(toAddressDto),
  };
}

export function toOrderSummary(o: OrderRec): OrderSummaryDto {
  return {
    id: o.id,
    number: formatOrderNumber(o.seq),
    email: o.email,
    status: o.status,
    paymentStatus: o.paymentStatus,
    currency: o.currency,
    totalMinor: o.totalMinor,
    createdAt: o.createdAt.toISOString(),
    expiresAt: o.expiresAt.toISOString(),
  };
}

/** Actions allowed in the current state (UI hints; every action is still guarded server-side). */
export function allowedActions(o: OrderRec, now: Date, refund: RefundRec | null, audience: 'customer' | 'admin'): OrderAction[] {
  const actions: OrderAction[] = [];
  if (audience === 'customer' && o.status === 'pending_payment' && o.expiresAt > now) actions.push('pay', 'cancel');
  if (o.status === 'confirmed' && o.paymentStatus === 'paid') actions.push('refund');
  if (audience === 'admin' && o.status === 'refunded' && refund?.restockStatus === 'pending_inspection') actions.push('restock');
  return actions;
}

export function toOrderDto(o: OrderWithLines, now: Date, refund: RefundRec | null, audience: 'customer' | 'admin'): OrderDto {
  return {
    ...toOrderSummary(o),
    customerId: o.customerId,
    deliveryCountry: o.deliveryCountry,
    taxRateBps: o.taxRateBps,
    taxationType: o.taxationType,
    deliveryMethodId: o.deliveryMethodId,
    deliveryMethodName: o.deliveryMethodName,
    subtotalMinor: o.subtotalMinor,
    discountMinor: o.discountMinor,
    shippingMinor: o.shippingMinor,
    taxMinor: o.taxMinor,
    deliveryAddress: o.deliveryAddress,
    billingAddress: o.billingAddress,
    lines: o.lines.map((l) => ({ ...l })),
    coupons: o.coupons.map((c) => ({
      code: c.code,
      discountPercentage: c.discountPercentage,
      category: c.category,
      discountMinor: c.discountMinor,
      status: c.status,
    })),
    allowedActions: allowedActions(o, now, refund, audience),
    serverTime: now.toISOString(),
  };
}

export function toNotificationDto(n: NotificationRec): NotificationDto {
  return {
    id: n.id,
    type: n.type,
    to: n.to,
    status: n.status,
    attempts: n.attempts,
    lastError: n.lastError,
    sentAt: n.sentAt?.toISOString() ?? null,
    createdAt: n.createdAt.toISOString(),
  };
}

export function toPaymentDto(p: PaymentAttemptRec): PaymentAttemptDto {
  return { id: p.id, outcome: p.outcome, providerRef: p.providerRef, createdAt: p.createdAt.toISOString() };
}

export function toRefundDto(r: RefundRec): RefundDto {
  return {
    reason: r.reason,
    note: r.note,
    restockStatus: r.restockStatus,
    providerRef: r.providerRef,
    requestedAt: r.requestedAt.toISOString(),
    completedAt: r.completedAt?.toISOString() ?? null,
  };
}

export function toAdminOrderDto(
  o: OrderWithLines,
  now: Date,
  extra: { events: OrderEventRec[]; notifications: NotificationRec[]; payments: PaymentAttemptRec[]; refund: RefundRec | null },
): AdminOrderDto {
  return {
    ...toOrderDto(o, now, extra.refund, 'admin'),
    events: extra.events.map((e) => ({ id: e.id, type: e.type, message: e.message, createdAt: e.createdAt.toISOString() })),
    notifications: extra.notifications.map(toNotificationDto),
    payments: extra.payments.map(toPaymentDto),
    refund: extra.refund ? toRefundDto(extra.refund) : null,
  };
}
