export type ErrorCode =
  | 'VALIDATION_FAILED'
  | 'INVALID_CREDENTIALS'
  | 'UNAUTHENTICATED'
  | 'NOT_FOUND'
  | 'BASKET_EMPTY'
  | 'BASKET_TOO_LARGE'
  | 'PRICE_NOT_AVAILABLE'
  | 'OUT_OF_STOCK'
  | 'COUPON_REJECTED'
  | 'COUPON_UNAVAILABLE'
  | 'ORDER_NOT_PAYABLE'
  | 'ORDER_EXPIRED'
  | 'INVALID_STATE'
  | 'IDEMPOTENCY_CONFLICT';

const STATUS: Record<ErrorCode, number> = {
  VALIDATION_FAILED: 400,
  INVALID_CREDENTIALS: 401,
  UNAUTHENTICATED: 401,
  NOT_FOUND: 404,
  BASKET_EMPTY: 422,
  BASKET_TOO_LARGE: 422,
  PRICE_NOT_AVAILABLE: 422,
  OUT_OF_STOCK: 409,
  COUPON_REJECTED: 422,
  COUPON_UNAVAILABLE: 409,
  ORDER_NOT_PAYABLE: 409,
  ORDER_EXPIRED: 409,
  INVALID_STATE: 409,
  IDEMPOTENCY_CONFLICT: 409,
};

/** Expected business failure; mapped to an HTTP status by the API's exception filter. */
export class DomainError extends Error {
  readonly httpStatus: number;
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.httpStatus = STATUS[code];
  }
}

export const notFound = (what: string) => new DomainError('NOT_FOUND', `${what} not found`);
