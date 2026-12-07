import type { DomainConfig } from './config';
import type { Clock, Mailer, PaymentProvider, Store } from './ports';
import { AuthService } from './services/auth.service';
import { BasketService, CatalogService } from './services/basket.service';
import { CheckoutService } from './services/checkout.service';
import { MaintenanceService } from './services/maintenance.service';
import { NotificationService } from './services/notification.service';
import { OrderService } from './services/order.service';
import { PaymentService } from './services/payment.service';
import { RefundService } from './services/refund.service';

export interface DomainDeps {
  store: Store;
  clock: Clock;
  config: DomainConfig;
  paymentProvider: PaymentProvider;
  mailer: Mailer;
}

/** Composition root shared by the API, the worker and the tests. */
export class Domain {
  readonly catalog: CatalogService;
  readonly baskets: BasketService;
  readonly auth: AuthService;
  readonly checkout: CheckoutService;
  readonly orders: OrderService;
  readonly payments: PaymentService;
  readonly refunds: RefundService;
  readonly notifications: NotificationService;
  readonly maintenance: MaintenanceService;

  constructor(readonly deps: DomainDeps) {
    const { store, clock, config, paymentProvider, mailer } = deps;
    this.catalog = new CatalogService(store);
    this.baskets = new BasketService(store);
    this.auth = new AuthService(store, config, this.baskets);
    this.checkout = new CheckoutService(store, clock, config, this.baskets);
    this.orders = new OrderService(store, clock);
    this.payments = new PaymentService(store, clock, paymentProvider, this.orders);
    this.refunds = new RefundService(store, clock, paymentProvider);
    this.notifications = new NotificationService(store, clock, mailer, config.emailMaxAttempts);
    this.maintenance = new MaintenanceService(store, clock);
  }
}
