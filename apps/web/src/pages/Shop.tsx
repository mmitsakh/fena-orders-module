import { grossUp, type ProductDto } from '@fena/shared';
import { useState } from 'react';
import { api, errorMessage } from '../api';
import { useLoad } from '../hooks';
import { useSession } from '../session';
import { ErrorBox, money, PageTitle } from '../components/ui';

export function Shop() {
  const s = useSession();
  const { currency, country } = s.prefs;
  const { data: products, error } = useLoad(() => api<ProductDto[]>(`/products?currency=${currency}`), [currency]);
  const tax = s.config?.taxProfiles.find((t) => t.country === country);
  const [msg, setMsg] = useState<{ id: string; text: string; ok: boolean } | null>(null);

  const add = async (p: ProductDto) => {
    const current = s.basket?.lines.find((l) => l.productId === p.id)?.quantity ?? 0;
    try {
      await s.setItem(p.id, current + 1);
      setMsg({ id: p.id, text: 'Added to basket', ok: true });
    } catch (e) {
      setMsg({ id: p.id, text: errorMessage(e), ok: false });
    }
  };

  return (
    <>
      <PageTitle
        right={
          tax && (
            <span className="text-sm text-slate-600">
              Prices {tax.taxationType === 'GROSS' ? `include ${tax.rateBps / 100}% VAT` : `exclude VAT (${tax.rateBps / 100}% added at checkout)`} for {country}
            </span>
          )
        }
      >
        Products
      </PageTitle>
      <ErrorBox error={error} />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {products?.map((p) => {
          const shown = p.priceMinor === null || !tax ? null : tax.taxationType === 'GROSS' ? grossUp(p.priceMinor, tax.rateBps) : p.priceMinor;
          const soldOut = !p.purchasable;
          return (
            <div key={p.id} className="card flex flex-col">
              <div className="mb-1 text-xs uppercase text-slate-500">{p.category ?? 'general'}</div>
              <h2 className="font-semibold">{p.name}</h2>
              <p className="mb-3 flex-1 text-sm text-slate-600">{p.shortDescription}</p>
              <div className="flex items-end justify-between">
                <div>
                  <div className="text-lg font-semibold">{shown === null ? 'N/A' : money(shown, currency)}</div>
                  <div className="text-xs text-slate-500">
                    {soldOut ? 'Sold out' : p.inStock > 0 ? `${p.inStock} in stock` : 'Made to order (backorder)'}
                  </div>
                </div>
                <button className="btn-primary" disabled={shown === null || soldOut} onClick={() => add(p)}>
                  Add
                </button>
              </div>
              {msg?.id === p.id && <p className={`mt-2 text-xs ${msg.ok ? 'text-emerald-700' : 'text-red-700'}`}>{msg.text}</p>}
            </div>
          );
        })}
      </div>
    </>
  );
}
