import { ORDER_STATUSES, type AdminOrderDto, type OrderSummaryDto, type Paginated, type RefundReason } from '@fena/shared';
import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { api, errorMessage } from '../api';
import { OrderDetails, StatusLine } from '../components/OrderDetails';
import { RefundForm } from '../components/RefundForm';
import { Badge, ErrorBox, fmtDate, money, PageTitle } from '../components/ui';
import { useLoad } from '../hooks';

// TODO(auth): the admin area must sit behind staff authentication; it is open for the take-home.

export function AdminOrders() {
  const [params, setParams] = useSearchParams();
  const status = params.get('status') ?? '';
  const email = params.get('email') ?? '';
  const page = Number(params.get('page') ?? 1);
  const [emailInput, setEmailInput] = useState(email);
  const qs = new URLSearchParams({ page: String(page), pageSize: '20', ...(status && { status }), ...(email && { email }) });
  const { data, error } = useLoad(() => api<Paginated<OrderSummaryDto>>(`/admin/orders?${qs}`), [qs.toString()]);
  const set = (k: string, v: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    if (k !== 'page') next.delete('page');
    setParams(next);
  };
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <>
      <PageTitle>Orders admin</PageTitle>
      <div className="mb-4 flex flex-wrap gap-2">
        <select aria-label="Status" className="input w-auto" value={status} onChange={(e) => set('status', e.target.value)}>
          <option value="">All statuses</option>
          {ORDER_STATUSES.map((s) => (
            <option key={s} value={s}>
              {s.replace(/_/g, ' ')}
            </option>
          ))}
        </select>
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            set('email', emailInput.trim());
          }}
        >
          <input className="input w-56" placeholder="Customer email" value={emailInput} onChange={(e) => setEmailInput(e.target.value)} />
          <button className="btn-secondary">Filter</button>
        </form>
      </div>
      <ErrorBox error={error} />
      <div className="card overflow-x-auto">
        <table className="table">
          <thead>
            <tr>
              <th>Order</th>
              <th>Customer</th>
              <th>Status</th>
              <th>Payment</th>
              <th className="text-right">Total</th>
              <th>Created</th>
            </tr>
          </thead>
          <tbody>
            {data?.items.map((o) => (
              <tr key={o.id}>
                <td>
                  <Link className="font-medium underline" to={`/admin/orders/${o.id}`}>
                    {o.number}
                  </Link>
                </td>
                <td>{o.email}</td>
                <td>
                  <Badge value={o.status} />
                </td>
                <td>
                  <Badge value={o.paymentStatus} />
                </td>
                <td className="text-right">{money(o.totalMinor, o.currency)}</td>
                <td className="whitespace-nowrap">{fmtDate(o.createdAt)}</td>
              </tr>
            ))}
            {data?.items.length === 0 && (
              <tr>
                <td colSpan={6} className="text-slate-500">
                  No orders match.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {data && (
        <div className="mt-3 flex items-center gap-2 text-sm">
          <button className="btn-secondary" disabled={page <= 1} onClick={() => set('page', String(page - 1))}>
            Previous
          </button>
          Page {page} of {pages} ({data.total} orders)
          <button className="btn-secondary" disabled={page >= pages} onClick={() => set('page', String(page + 1))}>
            Next
          </button>
        </div>
      )}
    </>
  );
}

export function AdminOrder() {
  const { id } = useParams();
  const { data: order, setData, error, reload } = useLoad(() => api<AdminOrderDto>(`/admin/orders/${id}`), [id]);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const act = async (path: string, body: unknown = {}) => {
    setBusy(true);
    try {
      setData(await api<AdminOrderDto>(`/admin/orders/${id}${path}`, { body }));
      setActionError(null);
    } catch (e) {
      setActionError(errorMessage(e));
      void reload();
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageTitle
        right={
          <div className="flex items-center gap-2">
            {order && <StatusLine order={order} />}
            <button className="btn-secondary py-1" onClick={() => void reload()}>
              Refresh
            </button>
          </div>
        }
      >
        <Link to="/admin" className="text-slate-400">
          Orders /
        </Link>{' '}
        {order?.number}
      </PageTitle>
      <div className="mb-4 space-y-2">
        <ErrorBox error={error ?? actionError} />
      </div>
      {order && (
        <div className="space-y-4">
          <div className="text-sm text-slate-600">
            {order.email}
            {order.status === 'pending_payment' && ` · payment window ends ${fmtDate(order.expiresAt)}`}
          </div>
          {(order.allowedActions.includes('refund') || order.allowedActions.includes('restock')) && (
            <div className="flex flex-wrap gap-2">
              {order.allowedActions.includes('refund') && (
                <RefundForm busy={busy} onSubmit={(reason: RefundReason, note) => act('/refund', { reason, note: note || undefined })} />
              )}
              {order.allowedActions.includes('restock') && (
                <>
                  <span className="self-center text-sm">Refunded items await inspection:</span>
                  <button className="btn-primary" disabled={busy} onClick={() => act('/restock', { decision: 'restocked' })}>
                    Return to stock
                  </button>
                  <button className="btn-danger" disabled={busy} onClick={() => act('/restock', { decision: 'written_off' })}>
                    Write off
                  </button>
                </>
              )}
            </div>
          )}
          <OrderDetails order={order} />
          <div className="grid gap-4 lg:grid-cols-3">
            <section className="card">
              <h2 className="mb-2 font-semibold">Timeline</h2>
              <ol className="space-y-2 text-sm">
                {order.events.map((e) => (
                  <li key={e.id}>
                    <div className="text-xs text-slate-500">{fmtDate(e.createdAt)}</div>
                    {e.message}
                  </li>
                ))}
              </ol>
            </section>
            <section className="card">
              <h2 className="mb-2 font-semibold">Emails</h2>
              {order.notifications.length === 0 && <p className="text-sm text-slate-500">None yet.</p>}
              <ul className="space-y-2 text-sm">
                {order.notifications.map((n) => (
                  <li key={n.id}>
                    <div className="flex items-center gap-2">
                      {n.type.replace(/_/g, ' ')} <Badge value={n.status} />
                    </div>
                    <div className="text-xs text-slate-500">
                      {n.attempts} attempt(s){n.sentAt ? `, sent ${fmtDate(n.sentAt)}` : ''}
                      {n.lastError ? `, last error: ${n.lastError}` : ''}
                    </div>
                    {n.status === 'failed' && (
                      <button className="btn-secondary mt-1 py-1" disabled={busy} onClick={() => act(`/notifications/${n.id}/resend`)}>
                        Resend
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </section>
            <section className="card">
              <h2 className="mb-2 font-semibold">Payments and refund</h2>
              <ul className="space-y-1 text-sm">
                {order.payments.map((p) => (
                  <li key={p.id} className="flex items-center gap-2">
                    <Badge value={p.outcome} /> <span className="text-xs text-slate-500">{fmtDate(p.createdAt)}</span>
                  </li>
                ))}
              </ul>
              {order.refund && (
                <div className="mt-3 text-sm">
                  Refund: {order.refund.reason.replace(/_/g, ' ')}
                  {order.refund.note ? ` (${order.refund.note})` : ''}, stock <Badge value={order.refund.restockStatus} />
                  <div className="text-xs text-slate-500">
                    {order.refund.completedAt ? `Completed ${fmtDate(order.refund.completedAt)}` : 'Processing'}
                  </div>
                </div>
              )}
            </section>
          </div>
        </div>
      )}
    </>
  );
}
