import { CanActivate, createParamDecorator, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { Domain } from '../domain/domain';

type AuthedRequest = FastifyRequest & { customerId?: string | null };

function bearer(req: FastifyRequest): string | undefined {
  const h = req.headers.authorization;
  return h?.startsWith('Bearer ') ? h.slice(7) : undefined;
}

/**
 * Requires a signed-in customer.
 * TODO(auth): verify a real session/JWT from an identity provider (expiry, revocation, CSRF if cookies).
 */
@Injectable()
export class CustomerGuard implements CanActivate {
  constructor(private readonly domain: Domain) {}
  canActivate(ctx: ExecutionContext): boolean {
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    const id = this.domain.auth.verifyToken(bearer(req));
    if (!id) throw new UnauthorizedException({ code: 'UNAUTHENTICATED', message: 'Sign in required' });
    req.customerId = id;
    return true;
  }
}

/** Guest or customer: attaches the customer id when a valid token is present. */
@Injectable()
export class OptionalCustomerGuard implements CanActivate {
  constructor(private readonly domain: Domain) {}
  canActivate(ctx: ExecutionContext): boolean {
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    req.customerId = this.domain.auth.verifyToken(bearer(req));
    return true;
  }
}

/**
 * Orders admin.
 * TODO(auth): require an authenticated staff user with an "orders:admin" role (SSO), and audit-log every action.
 * Currently open so the take-home admin screens work without accounts.
 */
@Injectable()
export class AdminGuard implements CanActivate {
  canActivate(): boolean {
    return true;
  }
}

export const CustomerId = createParamDecorator((_: unknown, ctx: ExecutionContext) => {
  return ctx.switchToHttp().getRequest<AuthedRequest>().customerId ?? null;
});
