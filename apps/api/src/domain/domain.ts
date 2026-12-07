import type { DomainConfig } from './config';
import type { Clock, Store } from './ports';
import { AuthService } from './services/auth.service';
import { BasketService, CatalogService } from './services/basket.service';
import { CheckoutService } from './services/checkout.service';
import { OrderService } from './services/order.service';

export interface DomainDeps {
  store: Store;
  clock: Clock;
  config: DomainConfig;
}

/** Composition root shared by the API, the worker and the tests. */
export class Domain {
  readonly catalog: CatalogService;
  readonly baskets: BasketService;
  readonly auth: AuthService;
  readonly checkout: CheckoutService;
  readonly orders: OrderService;

  constructor(readonly deps: DomainDeps) {
    const { store, clock, config } = deps;
    this.catalog = new CatalogService(store);
    this.baskets = new BasketService(store);
    this.auth = new AuthService(store, config, this.baskets);
    this.checkout = new CheckoutService(store, clock, config, this.baskets);
    this.orders = new OrderService(store, clock);
  }
}
