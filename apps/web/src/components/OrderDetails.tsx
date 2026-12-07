import type { OrderDto } from '@fena/shared';
import { Badge, fmtDate, money, taxLabel, TotalsTable } from './ui';

const addr = (a: OrderDto['deliveryAddress']) =>
  [`${a.firstName} ${a.lastName}`, a.line1, a.line2, `${a.city} ${a.postcode}`, a.country, a.phone].filter(Boolean).join(', ');

/** Lines, coupons, totals and addresses; shared by the customer and admin order pages. */
export function OrderDetails({ order }: { order: OrderDto }) {
  const c = order.currency;
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <div className="card overflow-x-auto lg:col-span-2">
        <table className="table">
          <thead>
            <tr>
              <th>Product</th>
              <th>Qty</th>
              <th className="hidden text-right sm:table-cell">Price</th>
              <th className="text-right">Amount</th>
              <th className="text-right">Discount</th>
            </tr>
          </thead>
          <tbody>
            {order.lines.map((l) => (
              <tr key={l.productId}>
                <td>
                  {l.name}
                  {l.backorderQuantity > 0 && <div className="text-xs text-amber-700">Backorder: {l.backorderQuantity}</div>}
                </td>
                <td>{l.quantity}</td>
                <td className="hidden text-right sm:table-cell">{money(l.unitPriceMinor, c)}</td>
                <td className="text-right">{money(l.lineAmountMinor, c)}</td>
                <td className="text-right">{l.discountMinor ? `-${money(l.discountMinor, c)}` : ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {order.coupons.length > 0 && (
          <div className="mt-3 space-y-1 text-sm">
            {order.coupons.map((cp) => (
              <div key={cp.code}>
                Coupon <strong>{cp.code}</strong> ({cp.discountPercentage}%{cp.category ? `, ${cp.category}` : ''}): -{money(cp.discountMinor, c)} <Badge value={cp.status} />
              </div>
            ))}
          </div>
        )}
      </div>
      <div className="card space-y-3 text-sm">
        <TotalsTable
          currency={c}
          rows={[
            { label: 'Subtotal', minor: order.subtotalMinor },
            { label: 'Discount', minor: order.discountMinor, negative: true },
            { label: `Delivery (${order.deliveryMethodName})`, minor: order.shippingMinor },
            { label: taxLabel(order.taxationType, order.taxRateBps), minor: order.taxMinor },
            { label: 'Total', minor: order.totalMinor, strong: true },
          ]}
        />
        <div>
          <div className="label">Delivery address</div>
          {addr(order.deliveryAddress)}
        </div>
        <div>
          <div className="label">Billing address</div>
          {addr(order.billingAddress)}
        </div>
        <div className="text-xs text-slate-500">Placed {fmtDate(order.createdAt)}</div>
      </div>
    </div>
  );
}

export function StatusLine({ order }: { order: OrderDto }) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      Order <Badge value={order.status} /> Payment <Badge value={order.paymentStatus} />
    </div>
  );
}
