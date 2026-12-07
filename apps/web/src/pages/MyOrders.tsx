import type { OrderDto, OrderSummaryDto, RefundReason } from '@fena/shared';
import { useState } from 'react';
import { Link, Navigate, useParams } from 'react-router';
import { api, errorMessage } from '../api';
import { OrderDetails, StatusLine } from '../components/OrderDetails';
import { RefundForm } from '../components/RefundForm';
import { Badge, ErrorBox, fmtDate, money, Notice, PageTitle } from '../components/ui';
import { useCountdown, useLoad } from '../hooks';
import { useSession } from '../session';

export function MyOrders() {
  const s = useSession();
  const { data, error } = useLoad(() => api<OrderSummaryDto[]>('/orders'), [s.customer?.id]);
  if (!s.ready) return null;
  if (!s.customer) return <Navigate to="/sign-in?next=/orders" replace />;
  return (
    <>
      <PageTitle>My orders</PageTitle>
      <ErrorBox error={error} />
      {data?.length === 0 && <p className="text-slate-600">No orders yet.</p>}
      <div className="space-y-2">
        {data?.map((o) => (
          <Link key={o.id} to={`/orders/${o.id}`} className="card flex flex-wrap items-center justify-between gap-2 hover:border-slate-400">
            <div>
              <div className="font-semibold">{o.number}</div>
              <div className="text-xs text-slate-500">{fmtDate(o.createdAt)}</div>
            </div>
            <div className="flex items-center gap-2">
              <Badge value={o.status} />
              <Badge value={o.paymentStatus} />
              <span className="font-semibold">{money(o.totalMinor, o.currency)}</span>
            </div>
          </Link>
        ))}
      </div>
    </>
  );
}

const fmtLeft = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

export function MyOrder() {
  const { id } = useParams();
  const s = useSession();
  const { data: order, setData, error, reload } = useLoad(() => api<OrderDto>(`/orders/${id}`), [id]);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const pending = order?.status === 'pending_payment';
  // When the countdown reaches zero, fetch once so the page shows "expired" without a refresh.
  const left = useCountdown(pending ? order?.expiresAt : undefined, order?.serverTime, () => void reload());

  if (!s.ready) return null;
  if (!s.customer) return <Navigate to={`/sign-in?next=/orders/${id}`} replace />;

  const act = async (fn: () => Promise<OrderDto>) => {
    setBusy(true);
    try {
      setData(await fn());
      setActionError(null);
    } catch (e) {
      setActionError(errorMessage(e));
      void reload();
    } finally {
      setBusy(false);
    }
  };
  // A new idempotency key per click: a double click on the same button cannot pay twice.
  const pay = (outcome: 'success' | 'failure') =>
    act(() => api<OrderDto>(`/orders/${id}/payments`, { body: { outcome, idempotencyKey: crypto.randomUUID() } }));
  const refund = (reason: RefundReason, note: string) =>
    act(() => api<OrderDto>(`/orders/${id}/refund`, { body: { reason, note: note || undefined } }));

  return (
    <>
      <PageTitle right={order && <StatusLine order={order} />}>Order {order?.number}</PageTitle>
      <div className="mb-4 space-y-2">
        <ErrorBox error={error ?? actionError} />
        {order?.paymentStatus === 'failed' && <Notice>The last payment attempt failed. You can try again.</Notice>}
        {order?.paymentStatus === 'refund_pending' && <Notice>Your refund is being processed.</Notice>}
        {order?.status === 'expired' && <Notice>This order was not paid within 10 minutes and has expired.</Notice>}
      </div>
      {order && (
        <>
          {order.allowedActions.length > 0 && (
            <div className="mb-4 flex flex-wrap items-center gap-2">
              {order.allowedActions.includes('pay') && (
                <>
                  <span className="text-sm text-slate-600">Simulated payment of {money(order.totalMinor, order.currency)}:</span>
                  <button className="btn-primary" disabled={busy} onClick={() => pay('success')}>
                    Pay (success)
                  </button>
                  <button className="btn-secondary" disabled={busy} onClick={() => pay('failure')}>
                    Pay (failure)
                  </button>
                  {left !== null && <span className="text-sm text-amber-700">Expires in {fmtLeft(left)}</span>}
                </>
              )}
              {order.allowedActions.includes('cancel') && (
                <button className="btn-danger" disabled={busy} onClick={() => act(() => api<OrderDto>(`/orders/${id}/cancel`, { body: {} }))}>
                  Cancel order
                </button>
              )}
              {order.allowedActions.includes('refund') && <RefundForm busy={busy} onSubmit={refund} />}
            </div>
          )}
          <OrderDetails order={order} />
        </>
      )}
    </>
  );
}
