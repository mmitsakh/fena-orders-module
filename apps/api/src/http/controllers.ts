import { Body, Controller, Get, HttpCode, Param, Patch, Post, Put, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  adminOrderQuerySchema,
  basketDetailsSchema,
  catalogQuerySchema,
  checkoutSchema,
  createBasketSchema,
  deliveryMethodsQuerySchema,
  paymentSchema,
  refundSchema,
  restockDecisionSchema,
  setBasketItemSchema,
  signInSchema,
  updateBasketSchema,
  type AdminOrderQuery,
  type BasketDetailsRequest,
  type CheckoutRequestParsed,
  type CreateBasketRequest,
  type DeliveryMethodsQuery,
  type PaymentRequest,
  type RefundRequest,
  type RestockDecisionRequest,
  type SetBasketItemRequest,
  type SignInRequest,
  type UpdateBasketRequest,
} from '@fena/shared';
import { Domain } from '../domain/domain';
import { AdminGuard, CustomerGuard, CustomerId, OptionalCustomerGuard } from './auth.guard';
import { openApi, ZodPipe } from './zod';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly domain: Domain) {}

  @Post('sign-in')
  @HttpCode(200)
  @ApiOperation({ summary: 'Simulated email-only sign-in; merges the guest basket into the customer basket' })
  @ApiBody({ schema: openApi(signInSchema) })
  signIn(@Body(new ZodPipe(signInSchema)) body: SignInRequest) {
    return this.domain.auth.signIn(body.email, body.basketId);
  }

  @Get('me')
  @ApiBearerAuth()
  @UseGuards(CustomerGuard)
  me(@CustomerId() customerId: string) {
    return this.domain.auth.me(customerId);
  }
}

@ApiTags('catalog')
@Controller()
export class CatalogController {
  constructor(private readonly domain: Domain) {}

  @Get('config')
  @ApiOperation({ summary: 'Countries, currencies, tax profiles, delivery methods, coupon limit' })
  config() {
    return this.domain.catalog.config();
  }

  @Get('delivery-methods')
  @ApiOperation({ summary: 'Delivery (shipping) methods; pass ?currency= to get priceMinor in that currency' })
  deliveryMethods(@Query(new ZodPipe(deliveryMethodsQuerySchema)) q: DeliveryMethodsQuery) {
    return this.domain.catalog.listDeliveryMethods(q.currency);
  }

  @Get('products')
  @ApiOperation({ summary: 'Catalogue with net prices in the given currency (null = N/A)' })
  products(@Query(new ZodPipe(catalogQuerySchema)) q: { currency: 'GBP' | 'EUR' }) {
    return this.domain.catalog.listProducts(q.currency);
  }
}

@ApiTags('basket')
@ApiBearerAuth()
@UseGuards(OptionalCustomerGuard)
@Controller('baskets')
export class BasketController {
  constructor(private readonly domain: Domain) {}

  @Post()
  @ApiOperation({ summary: 'Create a basket (guest) or return the signed-in customer’s basket' })
  @ApiBody({ schema: openApi(createBasketSchema) })
  create(@CustomerId() customerId: string | null, @Body(new ZodPipe(createBasketSchema)) body: CreateBasketRequest) {
    return this.domain.baskets.create(customerId, body.currency, body.country);
  }

  @Get(':id')
  view(@CustomerId() customerId: string | null, @Param('id') id: string) {
    return this.domain.baskets.view(id, customerId);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Switch currency and/or site country; re-prices the basket' })
  @ApiBody({ schema: openApi(updateBasketSchema) })
  update(
    @CustomerId() customerId: string | null,
    @Param('id') id: string,
    @Body(new ZodPipe(updateBasketSchema)) body: UpdateBasketRequest,
  ) {
    return this.domain.baskets.update(id, customerId, body);
  }

  @Patch(':id/details')
  @UseGuards(CustomerGuard)
  @ApiOperation({
    summary: 'Save delivery address, billing address and delivery method on the basket (signed-in customers)',
    description: 'Omitted fields stay as they are; null clears a field. Checkout uses these when its body leaves them out.',
  })
  @ApiBody({
    schema: openApi(basketDetailsSchema),
    examples: {
      savedAddresses: {
        summary: 'Saved addresses and a delivery method',
        value: { delivery: { savedAddressId: '<address id from GET /auth/me>' }, billing: null, deliveryMethodId: 'standard' },
      },
      newAddress: {
        summary: 'New delivery address (saved to the address book at checkout)',
        value: {
          delivery: {
            address: { firstName: 'Alex', lastName: 'Example', line1: '1 Sample Street', line2: null, city: 'London', postcode: 'SW1A 1AA', country: 'GB', phone: '+44 20 7946 0000' },
            save: true,
          },
          deliveryMethodId: 'express',
        },
      },
      flatAddress: {
        summary: 'Same, with the address fields directly',
        value: {
          delivery: { firstName: 'Alex', lastName: 'Example', line1: '1 Sample Street', city: 'London', postcode: 'SW1A 1AA', country: 'GB', phone: '+44 20 7946 0000' },
        },
      },
      clear: { summary: 'Clear the billing address', value: { billing: null } },
    },
  })
  updateDetails(
    @CustomerId() customerId: string,
    @Param('id') id: string,
    @Body(new ZodPipe(basketDetailsSchema)) body: BasketDetailsRequest,
  ) {
    return this.domain.baskets.updateDetails(id, customerId, body);
  }

  @Put(':id/items')
  @ApiOperation({ summary: 'Set the quantity of a product (0 removes it)' })
  @ApiBody({ schema: openApi(setBasketItemSchema) })
  setItem(
    @CustomerId() customerId: string | null,
    @Param('id') id: string,
    @Body(new ZodPipe(setBasketItemSchema)) body: SetBasketItemRequest,
  ) {
    return this.domain.baskets.setItem(id, customerId, body.productId, body.quantity);
  }
}

@ApiTags('checkout')
@ApiBearerAuth()
@UseGuards(CustomerGuard)
@Controller()
export class CheckoutController {
  constructor(private readonly domain: Domain) {}

  @Post('checkout/quote')
  @HttpCode(200)
  @ApiOperation({ summary: 'Price the basket for an address, delivery method and coupons (reserves nothing)' })
  @ApiBody({ schema: openApi(checkoutSchema) })
  quote(@CustomerId() customerId: string, @Body(new ZodPipe(checkoutSchema)) body: CheckoutRequestParsed) {
    return this.domain.checkout.quote(customerId, body);
  }

  @Post('orders')
  @ApiOperation({ summary: 'Place the order (reserves stock and coupons; pay within the expiry window)' })
  @ApiBody({ schema: openApi(checkoutSchema) })
  place(@CustomerId() customerId: string, @Body(new ZodPipe(checkoutSchema)) body: CheckoutRequestParsed) {
    return this.domain.checkout.placeOrder(customerId, body);
  }
}

@ApiTags('orders')
@ApiBearerAuth()
@UseGuards(CustomerGuard)
@Controller('orders')
export class OrdersController {
  constructor(private readonly domain: Domain) {}

  @Get()
  mine(@CustomerId() customerId: string) {
    return this.domain.orders.listForCustomer(customerId);
  }

  @Get(':id')
  get(@CustomerId() customerId: string, @Param('id') id: string) {
    return this.domain.orders.getForCustomer(customerId, id);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @ApiOperation({ summary: 'Cancel an unpaid order (releases stock and coupons)' })
  cancel(@CustomerId() customerId: string, @Param('id') id: string) {
    return this.domain.orders.cancel(customerId, id);
  }

  @Post(':id/payments')
  @HttpCode(200)
  @ApiOperation({ summary: 'Simulated payment attempt; the shopper picks success or failure. Idempotent per key.' })
  @ApiBody({ schema: openApi(paymentSchema) })
  pay(@CustomerId() customerId: string, @Param('id') id: string, @Body(new ZodPipe(paymentSchema)) body: PaymentRequest) {
    return this.domain.payments.pay(customerId, id, body);
  }

  @Post(':id/refund')
  @HttpCode(202)
  @ApiOperation({ summary: 'Request a full refund of a paid order (processed in the background)' })
  @ApiBody({ schema: openApi(refundSchema) })
  async refund(@CustomerId() customerId: string, @Param('id') id: string, @Body(new ZodPipe(refundSchema)) body: RefundRequest) {
    await this.domain.orders.loadOwned(customerId, id);
    await this.domain.refunds.request(id, body, 'customer');
    return this.domain.orders.getForCustomer(customerId, id);
  }
}

@ApiTags('admin')
@UseGuards(AdminGuard)
@Controller('admin/orders')
export class AdminOrdersController {
  constructor(private readonly domain: Domain) {}

  @Get()
  @ApiOperation({ summary: 'List orders, filter by status and email' })
  list(@Query(new ZodPipe(adminOrderQuerySchema)) q: AdminOrderQuery) {
    return this.domain.orders.listForAdmin(q);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Order detail with timeline, emails, payments, refund and allowed actions' })
  get(@Param('id') id: string) {
    return this.domain.orders.getForAdmin(id);
  }

  @Post(':id/refund')
  @HttpCode(202)
  @ApiOperation({ summary: 'Refund a paid order in full (processed in the background)' })
  @ApiBody({ schema: openApi(refundSchema) })
  async refund(@Param('id') id: string, @Body(new ZodPipe(refundSchema)) body: RefundRequest) {
    await this.domain.refunds.request(id, body, 'admin');
    return this.domain.orders.getForAdmin(id);
  }

  @Post(':id/restock')
  @HttpCode(200)
  @ApiOperation({ summary: 'Decide restock for a refund awaiting inspection' })
  @ApiBody({ schema: openApi(restockDecisionSchema) })
  async restock(@Param('id') id: string, @Body(new ZodPipe(restockDecisionSchema)) body: RestockDecisionRequest) {
    await this.domain.refunds.decideRestock(id, body.decision);
    return this.domain.orders.getForAdmin(id);
  }

  @Post(':id/notifications/:notificationId/resend')
  @HttpCode(202)
  @ApiOperation({ summary: 'Queue a failed email again' })
  async resend(@Param('id') id: string, @Param('notificationId') notificationId: string) {
    await this.domain.notifications.resend(id, notificationId);
    return this.domain.orders.getForAdmin(id);
  }
}
