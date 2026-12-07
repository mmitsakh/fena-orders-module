import { priceIn, type AddressInput, type CheckoutRequest, type OrderDto, type QuoteDto } from '@fena/shared';
import { useEffect, useMemo, useState } from 'react';
import { Navigate, useNavigate } from 'react-router';
import { api, errorMessage } from '../api';
import { AddressForm, emptyAddress, isComplete } from '../components/AddressForm';
import { ErrorBox, money, Notice, PageTitle, taxLabel, TotalsTable } from '../components/ui';
import { useSession } from '../session';

type Choice = { mode: 'saved'; id: string } | { mode: 'new' };

/** Waits for the session, then guards: signed in and a non-empty basket. */
export function Checkout() {
  const s = useSession();
  if (!s.ready) return null;
  if (!s.customer) return <Navigate to="/sign-in?next=/checkout" replace />;
  if (!s.basket || s.basket.lines.length === 0) return <Navigate to="/basket" replace />;
  return <CheckoutForm />;
}

function CheckoutForm() {
  const s = useSession();
  const navigate = useNavigate();
  const customer = s.customer;
  const saved = customer?.addresses ?? [];
  const billingSaved = saved.find((a) => a.isBilling);

  // Default delivery address: a saved one in the site country, else any saved one, else a new one.
  const [delivery, setDelivery] = useState<Choice>(() => {
    const pick = saved.find((a) => a.country === s.prefs.country) ?? saved[0];
    return pick?.id ? { mode: 'saved', id: pick.id } : { mode: 'new' };
  });
  const [newDelivery, setNewDelivery] = useState<AddressInput>(emptyAddress(s.prefs.country));
  const [saveDelivery, setSaveDelivery] = useState(true);
  const [billingMode, setBillingMode] = useState<'default' | 'saved' | 'new'>('default');
  const [billingSavedId, setBillingSavedId] = useState(saved[0]?.id ?? '');
  const [newBilling, setNewBilling] = useState<AddressInput>(emptyAddress(s.prefs.country));
  const [methodId, setMethodId] = useState('');
  const [couponInput, setCouponInput] = useState('');
  const [coupons, setCoupons] = useState<string[]>([]);
  const [quote, setQuote] = useState<QuoteDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!methodId && s.config?.deliveryMethods[0]) setMethodId(s.config.deliveryMethods[0].id);
  }, [s.config, methodId]);

  const request: CheckoutRequest | null = useMemo(() => {
    if (!s.basket || !methodId) return null;
    const deliveryChoice =
      delivery.mode === 'saved' ? { savedAddressId: delivery.id } : isComplete(newDelivery) ? { address: newDelivery, save: saveDelivery } : null;
    if (!deliveryChoice) return null;
    let billing: CheckoutRequest['billing'];
    if (billingMode === 'saved' && billingSavedId) billing = { savedAddressId: billingSavedId };
    if (billingMode === 'new') {
      if (!isComplete(newBilling)) return null;
      billing = { address: newBilling };
    }
    return { basketId: s.basket.id, delivery: deliveryChoice, billing, deliveryMethodId: methodId, couponCodes: coupons };
  }, [s.basket, methodId, delivery, newDelivery, saveDelivery, billingMode, billingSavedId, newBilling, coupons]);

  // Re-price whenever an input changes (debounced). Quoting reserves nothing.
  useEffect(() => {
    if (!request) return setQuote(null);
    const t = setTimeout(() => {
      api<QuoteDto>('/checkout/quote', { body: request })
        .then((q) => {
          setQuote(q);
          setError(null);
        })
        .catch((e) => setError(errorMessage(e)));
    }, 250);
    return () => clearTimeout(t);
  }, [request]);

  if (!s.basket) return null;

  const place = async () => {
    if (!request) return;
    setBusy(true);
    try {
      const order = await api<OrderDto>('/orders', { body: request });
      await s.refreshBasket();
      await s.refreshCustomer();
      navigate(`/orders/${order.id}`);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const max = s.config?.maxCouponsPerOrder ?? 1;
  const currency = s.basket.currency;
  const addressText = (a: (typeof saved)[number]) => `${a.firstName} ${a.lastName}, ${a.line1}, ${a.city} ${a.postcode}, ${a.country}`;

  return (
    <>
      <PageTitle>Checkout</PageTitle>
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <section className="card space-y-3">
            <h2 className="font-semibold">Delivery address</h2>
            {saved.map((a) => (
              <label key={a.id} className="flex items-start gap-2 text-sm">
                <input type="radio" checked={delivery.mode === 'saved' && delivery.id === a.id} onChange={() => setDelivery({ mode: 'saved', id: a.id! })} />
                <span>{addressText(a)}</span>
              </label>
            ))}
            <label className="flex items-center gap-2 text-sm">
              <input type="radio" checked={delivery.mode === 'new'} onChange={() => setDelivery({ mode: 'new' })} />
              <span>New address</span>
            </label>
            {delivery.mode === 'new' && (
              <>
                <AddressForm idPrefix="delivery" value={newDelivery} onChange={setNewDelivery} />
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={saveDelivery} onChange={(e) => setSaveDelivery(e.target.checked)} /> Save to my addresses
                </label>
              </>
            )}
          </section>

          <section className="card space-y-3">
            <h2 className="font-semibold">Billing address</h2>
            <label className="flex items-center gap-2 text-sm">
              <input type="radio" checked={billingMode === 'default'} onChange={() => setBillingMode('default')} />
              {billingSaved ? `My billing address (${addressText(billingSaved)})` : 'Same as delivery address'}
            </label>
            {saved.length > 0 && (
              <label className="flex items-center gap-2 text-sm">
                <input type="radio" checked={billingMode === 'saved'} onChange={() => setBillingMode('saved')} />
                Another saved address
                {billingMode === 'saved' && (
                  <select className="input ml-2 w-auto" value={billingSavedId} onChange={(e) => setBillingSavedId(e.target.value)}>
                    {saved.map((a) => (
                      <option key={a.id} value={a.id}>
                        {addressText(a)}
                      </option>
                    ))}
                  </select>
                )}
              </label>
            )}
            <label className="flex items-center gap-2 text-sm">
              <input type="radio" checked={billingMode === 'new'} onChange={() => setBillingMode('new')} /> A different billing address
            </label>
            {billingMode === 'new' && <AddressForm idPrefix="billing" value={newBilling} onChange={setNewBilling} />}
          </section>

          <section className="card space-y-2">
            <h2 className="font-semibold">Delivery method</h2>
            {s.config?.deliveryMethods.map((m) => {
              const price = priceIn(m.priceList, currency);
              return (
                <label key={m.id} className="flex items-center gap-2 text-sm">
                  <input type="radio" checked={methodId === m.id} onChange={() => setMethodId(m.id)} />
                  {m.name} ({price ? `${money(price, currency)} excl. VAT` : 'free'})
                </label>
              );
            })}
          </section>

          <section className="card space-y-2">
            <h2 className="font-semibold">Coupons</h2>
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                const code = couponInput.trim().toUpperCase();
                if (code && !coupons.includes(code)) setCoupons([...coupons, code].slice(-max));
                setCouponInput('');
              }}
            >
              <input className="input" placeholder="Coupon code" value={couponInput} onChange={(e) => setCouponInput(e.target.value)} />
              <button className="btn-secondary">Apply</button>
            </form>
            {quote?.coupons.map((c) => (
              <div key={c.code} className="flex items-center justify-between text-sm">
                <span className={c.accepted ? 'text-emerald-700' : 'text-red-700'}>
                  {c.code}: {c.accepted ? `-${money(c.discountMinor ?? 0, currency)}` : c.error}
                </span>
                <button className="text-xs underline" onClick={() => setCoupons(coupons.filter((x) => x !== c.code))}>
                  Remove
                </button>
              </div>
            ))}
            {max > 1 && <p className="text-xs text-slate-500">Up to {max} coupons per order.</p>}
          </section>
        </div>

        <aside className="card h-fit space-y-3">
          <h2 className="font-semibold">Review</h2>
          <ErrorBox error={error} />
          {!quote && <p className="text-sm text-slate-500">Choose a delivery address to see the total.</p>}
          {quote && (
            <>
              <ul className="space-y-1 text-sm">
                {quote.lines.map((l) => (
                  <li key={l.productId} className="flex justify-between gap-2">
                    <span>
                      {l.quantity} × {l.name}
                      {l.backorderQuantity > 0 && <span className="text-xs text-amber-700"> (backorder {l.backorderQuantity})</span>}
                    </span>
                    <span>{money(l.lineAmountMinor, currency)}</span>
                  </li>
                ))}
              </ul>
              <TotalsTable
                currency={currency}
                rows={[
                  { label: 'Subtotal', minor: quote.totals?.subtotalMinor },
                  { label: 'Discount', minor: quote.totals?.discountMinor, negative: true },
                  { label: 'Delivery', minor: quote.totals?.shippingMinor },
                  { label: `${taxLabel(quote.taxationType, quote.taxRateBps)}, ${quote.deliveryCountry}`, minor: quote.totals?.taxMinor },
                  { label: 'Total', minor: quote.totals?.totalMinor, strong: true },
                ]}
              />
              {quote.problems.map((p) => (
                <Notice key={p}>{p}</Notice>
              ))}
              <button className="btn-primary w-full" disabled={!quote.canPlaceOrder || busy} onClick={place}>
                Place order
              </button>
              <p className="text-xs text-slate-500">Items are reserved for 10 minutes while you pay.</p>
            </>
          )}
        </aside>
      </div>
    </>
  );
}
