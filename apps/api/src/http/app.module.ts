import { Module } from '@nestjs/common';
import { DomainModule } from '../domain/domain.module';
import {
  AdminOrdersController,
  AuthController,
  BasketController,
  CatalogController,
  CheckoutController,
  OrdersController,
} from './controllers';
import { HealthController } from './health.controller';

@Module({
  imports: [DomainModule],
  controllers: [
    HealthController,
    AuthController,
    CatalogController,
    BasketController,
    CheckoutController,
    OrdersController,
    AdminOrdersController,
  ],
})
export class AppModule {}
