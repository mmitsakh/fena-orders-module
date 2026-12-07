import { MAX_LINE_QUANTITY } from '@fena/shared';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { errorMessage } from '../api';
import { useSession } from '../session';
import { ErrorBox, money, Notice, PageTitle, taxLabel, TotalsTable } from '../components/ui';

export function Basket() {
  const s = useSession();
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const b = s.basket;

  const setQty = async (productId: string, qty: number) => {
    try {
      await s.setItem(productId, Math.max(0, Math.min(MAX_LINE_QUANTITY, qty)));
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  if (!s.ready) return null;
  if (!b || b.lines.length === 0) {
    return (
      <>
        <PageTitle>Basket</PageTitle>
        <p className="text-slate-600">
          Your basket is empty. <Link to="/" className="underline">Browse products</Link>
        </p>
      </>
    );
  }

  return (
    <>
      <PageTitle>Basket</PageTitle>
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="card overflow-x-auto lg:col-span-2">
          <ErrorBox error={error} />
          <table className="table">
            <thead>
              <tr>
                <th>Product</th>
                <th>Qty</th>
                <th className="hidden text-right sm:table-cell">Price</th>
                <th className="text-right">Amount</th>
              </tr>
            </thead>
            <tbody>
              {b.lines.map((l) => (
                <tr key={l.productId}>
                  <td>
                    {l.name}
                    {!l.available && <div className="text-xs text-red-700">Not available in {b.currency}: remove it to check out</div>}
                    {l.backorderQuantity > 0 && <div className="text-xs text-amber-700">Backorder: {l.backorderQuantity}</div>}
                  </td>
                  <td>
                    <div className="flex items-center gap-1">
                      <button className="btn-secondary px-2 py-0.5" onClick={() => setQty(l.productId, l.quantity - 1)} aria-label="Decrease">
                        −
                      </button>
                      <span className="w-6 text-center">{l.quantity}</span>
                      <button className="btn-secondary px-2 py-0.5" onClick={() => setQty(l.productId, l.quantity + 1)} aria-label="Increase">
                        +
                      </button>
                      <button className="ml-2 text-xs text-red-700 underline" onClick={() => setQty(l.productId, 0)}>
                        Remove
                      </button>
                    </div>
                  </td>
                  <td className="hidden text-right sm:table-cell">{money(l.unitPriceMinor, b.currency)}</td>
                  <td className="text-right">{money(l.lineAmountMinor, b.currency)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="card space-y-3">
          <TotalsTable
            currency={b.currency}
            rows={[
              { label: 'Subtotal', minor: b.totals?.subtotalMinor },
              { label: taxLabel(b.taxationType, b.taxRateBps), minor: b.totals?.taxMinor },
              { label: 'Total before delivery', minor: b.totals?.totalMinor, strong: true },
            ]}
          />
          <p className="text-xs text-slate-500">Delivery, coupons and the tax of your delivery country are applied at checkout.</p>
          {!b.available && <Notice>Totals are not available while some items have no price in {b.currency}.</Notice>}
          <button
            className="btn-primary w-full"
            disabled={!b.available}
            onClick={() => navigate(s.customer ? '/checkout' : '/sign-in?next=/checkout')}
          >
            {s.customer ? 'Checkout' : 'Sign in to check out'}
          </button>
        </div>
      </div>
    </>
  );
}
