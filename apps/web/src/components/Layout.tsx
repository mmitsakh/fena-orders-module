import { COUNTRIES, CURRENCIES, type Country, type Currency } from '@fena/shared';
import { useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router';
import { errorMessage } from '../api';
import { useSession } from '../session';
import { ErrorBox } from './ui';

const nav = ({ isActive }: { isActive: boolean }) =>
  `rounded-md px-2 py-1 text-sm ${isActive ? 'bg-slate-900 text-white' : 'text-slate-700 hover:bg-slate-200'}`;

export function Layout() {
  const s = useSession();
  const { pathname } = useLocation();
  const [error, setError] = useState<string | null>(null);
  // Currency and country can be switched anywhere except during checkout.
  const inCheckout = pathname.startsWith('/checkout');
  const run = (p: Promise<void>) => p.then(() => setError(null)).catch((e) => setError(errorMessage(e)));

  return (
    <div className="min-h-screen">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-2 px-4 py-3">
          <Link to="/" className="mr-2 text-lg font-bold">
            Fena Shop
          </Link>
          <nav className="flex flex-wrap gap-1">
            <NavLink to="/" end className={nav}>
              Products
            </NavLink>
            <NavLink to="/basket" className={nav}>
              Basket{s.basket?.itemCount ? ` (${s.basket.itemCount})` : ''}
            </NavLink>
            {s.customer && (
              <NavLink to="/orders" className={nav}>
                My orders
              </NavLink>
            )}
            <NavLink to="/admin" className={nav}>
              Orders admin
            </NavLink>
          </nav>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <select
              aria-label="Country"
              className="input w-auto py-1"
              value={s.prefs.country}
              disabled={inCheckout}
              title={inCheckout ? 'Country is fixed during checkout' : 'Sets tax display and default delivery country'}
              onChange={(e) => run(s.setCountry(e.target.value as Country))}
            >
              {COUNTRIES.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
            <select
              aria-label="Currency"
              className="input w-auto py-1"
              value={s.prefs.currency}
              disabled={inCheckout}
              title={inCheckout ? 'Currency is fixed during checkout' : 'Prices are shown in this currency'}
              onChange={(e) => run(s.setCurrency(e.target.value as Currency))}
            >
              {CURRENCIES.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
            {s.customer ? (
              <>
                <span className="hidden text-sm text-slate-600 sm:inline">{s.customer.email}</span>
                <button className="btn-secondary py-1" onClick={s.signOut}>
                  Sign out
                </button>
              </>
            ) : (
              <Link to="/sign-in" className="btn-primary py-1">
                Sign in
              </Link>
            )}
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-6">
        <div className="mb-4">
          <ErrorBox error={error} />
        </div>
        <Outlet />
      </main>
    </div>
  );
}
