import { createHmac, timingSafeEqual } from 'node:crypto';
import { emailSchema, type SignInResponse } from '@fena/shared';
import type { DomainConfig } from '../config';
import { DomainError } from '../errors';
import { toCustomerDto } from '../mappers';
import type { Store } from '../ports';
import type { CustomerRec } from '../types';
import type { BasketService } from './basket.service';

/**
 * Simulated sign-in: email only, no password.
 * TODO(auth): replace with a real identity provider (password/passkey/OIDC), short-lived
 * access tokens and refresh rotation. The token below only proves "this API issued it".
 */
export class AuthService {
  constructor(
    private readonly store: Store,
    private readonly config: DomainConfig,
    private readonly baskets: BasketService,
  ) {}

  async signIn(rawEmail: string, guestBasketId?: string): Promise<SignInResponse> {
    const parsed = emailSchema.safeParse(rawEmail);
    // Same generic error for malformed and unknown emails: no account enumeration.
    const customer = parsed.success ? await this.store.customers.findByEmail(parsed.data) : null;
    if (!customer) throw new DomainError('INVALID_CREDENTIALS', 'Invalid login credentials');
    const basketId = await this.baskets.mergeOnSignIn(customer.id, guestBasketId);
    return { token: this.issueToken(customer.id), customer: await this.customerDto(customer), basketId };
  }

  async me(customerId: string) {
    const customer = await this.store.customers.findById(customerId);
    if (!customer) throw new DomainError('UNAUTHENTICATED', 'Not signed in');
    return this.customerDto(customer);
  }

  private async customerDto(customer: CustomerRec) {
    const [addresses, coupons] = await Promise.all([
      this.store.customers.listAddresses(customer.id),
      this.store.coupons.listByOwner(customer.id),
    ]);
    return toCustomerDto(customer, addresses, coupons);
  }

  issueToken(customerId: string): string {
    return `${customerId}.${this.sign(customerId)}`;
  }

  /** Returns the customer id, or null for a missing/forged token. */
  verifyToken(token: string | undefined | null): string | null {
    if (!token) return null;
    const dot = token.lastIndexOf('.');
    if (dot <= 0) return null;
    const id = token.slice(0, dot);
    const expected = Buffer.from(this.sign(id));
    const given = Buffer.from(token.slice(dot + 1));
    return expected.length === given.length && timingSafeEqual(expected, given) ? id : null;
  }

  private sign(value: string) {
    return createHmac('sha256', this.config.authTokenSecret).update(value).digest('base64url');
  }
}
