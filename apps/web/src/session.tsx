import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { BasketDto, Country, Currency, CustomerDto, SignInResponse, StoreConfigDto } from '@fena/shared';
import { api, tokenStore } from './api';

const PREFS_KEY = 'fena.prefs';
const BASKET_KEY = 'fena.basket';

interface Prefs {
  country: Country;
  currency: Currency;
}

interface Session {
  config: StoreConfigDto | null;
  prefs: Prefs;
  customer: CustomerDto | null;
  /** False until the stored session has been checked; pages wait before redirecting to sign-in. */
  ready: boolean;
  basket: BasketDto | null;
  setCountry(c: Country): Promise<void>;
  setCurrency(c: Currency): Promise<void>;
  setItem(productId: string, quantity: number): Promise<BasketDto>;
  refreshBasket(): Promise<void>;
  signIn(email: string): Promise<void>;
  signOut(): void;
  refreshCustomer(): Promise<void>;
}

const Ctx = createContext<Session | null>(null);

function loadPrefs(): Prefs {
  try {
    const p = JSON.parse(localStorage.getItem(PREFS_KEY) ?? '');
    if (p.country && p.currency) return p;
  } catch {
    /* first visit */
  }
  return { country: 'GB', currency: 'GBP' };
}

/**
 * Site-wide state: chosen country (tax display + default delivery country), currency, the
 * signed-in customer and the server-side basket. Currency and country live on the basket on the
 * server; the browser only remembers the basket id and the last choice.
 */
export function SessionProvider({ children }: { children: ReactNode }) {
  const [config, setConfig] = useState<StoreConfigDto | null>(null);
  const [prefs, setPrefs] = useState<Prefs>(loadPrefs);
  const [customer, setCustomer] = useState<CustomerDto | null>(null);
  const [ready, setReady] = useState(false);
  const [basket, setBasket] = useState<BasketDto | null>(null);

  const savePrefs = (p: Prefs) => {
    setPrefs(p);
    localStorage.setItem(PREFS_KEY, JSON.stringify(p));
  };

  const acceptBasket = useCallback((b: BasketDto | null) => {
    setBasket(b);
    if (b) {
      localStorage.setItem(BASKET_KEY, b.id);
      savePrefs({ country: b.country, currency: b.currency });
    } else localStorage.removeItem(BASKET_KEY);
  }, []);

  const ensureBasket = useCallback(async (): Promise<BasketDto> => {
    if (basket) return basket;
    const b = await api<BasketDto>('/baskets', { body: prefs });
    acceptBasket(b);
    return b;
  }, [basket, prefs, acceptBasket]);

  const refreshBasket = useCallback(async () => {
    const id = localStorage.getItem(BASKET_KEY);
    if (!id) return;
    try {
      acceptBasket(await api<BasketDto>(`/baskets/${id}`));
    } catch {
      acceptBasket(null);
    }
  }, [acceptBasket]);

  const refreshCustomer = useCallback(async () => {
    if (!tokenStore.get()) return setCustomer(null);
    try {
      setCustomer(await api<CustomerDto>('/auth/me'));
    } catch {
      tokenStore.set(null);
      setCustomer(null);
    }
  }, []);

  useEffect(() => {
    void api<StoreConfigDto>('/config').then(setConfig);
    void Promise.allSettled([refreshCustomer(), refreshBasket()]).then(() => setReady(true));
  }, [refreshCustomer, refreshBasket]);

  const update = useCallback(
    async (change: Partial<Prefs>) => {
      const next = { ...prefs, ...change };
      savePrefs(next);
      if (basket) acceptBasket(await api<BasketDto>(`/baskets/${basket.id}`, { method: 'PATCH', body: change }));
    },
    [prefs, basket, acceptBasket],
  );

  const value: Session = useMemo(
    () => ({
      config,
      prefs,
      customer,
      ready,
      basket,
      setCountry: (country) => update({ country }),
      setCurrency: (currency) => update({ currency }),
      async setItem(productId, quantity) {
        const b = await ensureBasket();
        const next = await api<BasketDto>(`/baskets/${b.id}/items`, { method: 'PUT', body: { productId, quantity } });
        acceptBasket(next);
        return next;
      },
      refreshBasket,
      async signIn(email) {
        const res = await api<SignInResponse>('/auth/sign-in', { body: { email, basketId: basket?.id } });
        tokenStore.set(res.token);
        setCustomer(res.customer);
        if (res.basketId) acceptBasket(await api<BasketDto>(`/baskets/${res.basketId}`));
        else {
          // No basket yet: start one with the customer's defaults.
          acceptBasket(null);
          savePrefs({ country: res.customer.deliveryCountry, currency: res.customer.orderCurrency });
        }
      },
      signOut() {
        tokenStore.set(null);
        setCustomer(null);
        acceptBasket(null);
      },
      refreshCustomer,
    }),
    [config, prefs, customer, ready, basket, update, ensureBasket, acceptBasket, refreshBasket, refreshCustomer],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSession() {
  const s = useContext(Ctx);
  if (!s) throw new Error('SessionProvider missing');
  return s;
}
