import { z } from 'zod';
import {
  CATEGORIES,
  COUNTRIES,
  CURRENCIES,
  MAX_LINE_QUANTITY,
  MAX_ORDER_LINES,
  ORDER_STATUSES,
  REFUND_REASONS,
} from './enums';

export const countrySchema = z.enum(COUNTRIES);
export const currencySchema = z.enum(CURRENCIES);
export const categorySchema = z.enum(CATEGORIES);

const trimmed = (max: number) => z.string().trim().min(1).max(max);

export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email().max(254));

export const signInSchema = z.object({
  email: z.string().max(320),
  /** Guest basket to merge into the customer's basket. */
  basketId: z.uuid().optional(),
});
export type SignInRequest = z.infer<typeof signInSchema>;

export const addressInputSchema = z.object({
  firstName: trimmed(100),
  lastName: trimmed(100),
  line1: trimmed(200),
  line2: z.string().trim().max(200).optional().nullable(),
  city: trimmed(100),
  postcode: trimmed(20),
  country: countrySchema,
  phone: z.string().trim().min(5).max(30).regex(/^[+0-9 ()-]+$/, 'Invalid phone number'),
});
export type AddressInput = z.infer<typeof addressInputSchema>;

export const createBasketSchema = z.object({
  currency: currencySchema,
  country: countrySchema,
});
export type CreateBasketRequest = z.infer<typeof createBasketSchema>;

export const updateBasketSchema = z
  .object({ currency: currencySchema.optional(), country: countrySchema.optional() })
  .refine((v) => v.currency !== undefined || v.country !== undefined, 'Nothing to update');
export type UpdateBasketRequest = z.infer<typeof updateBasketSchema>;

export const setBasketItemSchema = z.object({
  productId: z.string().min(1).max(64),
  /** 0 removes the line. */
  quantity: z.number().int().min(0).max(MAX_LINE_QUANTITY),
});
export type SetBasketItemRequest = z.infer<typeof setBasketItemSchema>;

const ADDRESS_CHOICE_HELP =
  'Send a saved address id ({ savedAddressId } or { addressId }) or a new address ' +
  '({ address: {...}, save? } or the address fields directly: firstName, lastName, line1, line2?, city, postcode, country, phone, save?)';

/**
 * A saved address or a new one. Four request shapes are accepted and normalised to two:
 * { savedAddressId } | { addressId } -> { savedAddressId }; { address, save? } | flat address fields -> { address, save? }.
 */
const addressChoiceSchema = z.union(
  [
    z.object({ savedAddressId: z.string().min(1) }),
    z.object({ addressId: z.string().min(1) }).transform((v) => ({ savedAddressId: v.addressId })),
    z.object({ address: addressInputSchema, save: z.boolean().optional() }),
    addressInputSchema
      .extend({ save: z.boolean().optional() })
      .transform(({ save, ...address }) => ({ address, ...(save === undefined ? {} : { save }) })),
  ],
  { error: ADDRESS_CHOICE_HELP },
);
export type AddressChoice = z.infer<typeof addressChoiceSchema>;

/**
 * Checkout details saved on the basket. Omitted field: unchanged. null: cleared.
 * Used by checkout when the request body leaves the same field out.
 */
export const basketDetailsSchema = z
  .object({
    delivery: addressChoiceSchema.nullable().optional(),
    billing: addressChoiceSchema.nullable().optional(),
    deliveryMethodId: z.string().min(1).max(32).nullable().optional(),
  })
  .refine(
    (v) => v.delivery !== undefined || v.billing !== undefined || v.deliveryMethodId !== undefined,
    'Nothing to update',
  );
export type BasketDetailsRequest = z.infer<typeof basketDetailsSchema>;

export const deliveryMethodsQuerySchema = z.object({ currency: currencySchema.optional() });
export type DeliveryMethodsQuery = z.infer<typeof deliveryMethodsQuerySchema>;

export const checkoutSchema = z.object({
  basketId: z.uuid(),
  /** Omitted: use the delivery address saved on the basket. */
  delivery: addressChoiceSchema.optional(),
  /** Omitted: the basket's billing choice, else the customer's billing address, else the delivery address. */
  billing: addressChoiceSchema.optional(),
  /** Omitted: use the delivery method saved on the basket. */
  deliveryMethodId: z.string().min(1).max(32).optional(),
  couponCodes: z.array(z.string().trim().min(1).max(40)).max(10).default([]),
});
export type CheckoutRequest = z.input<typeof checkoutSchema>;
export type CheckoutRequestParsed = z.infer<typeof checkoutSchema>;

export const paymentSchema = z.object({
  /** Mock provider: the shopper chooses the outcome. */
  outcome: z.enum(['success', 'failure']),
  idempotencyKey: z.string().min(8).max(100),
});
export type PaymentRequest = z.infer<typeof paymentSchema>;

export const refundSchema = z.object({
  reason: z.enum(REFUND_REASONS),
  note: z.string().trim().max(500).optional(),
});
export type RefundRequest = z.infer<typeof refundSchema>;

export const restockDecisionSchema = z.object({
  decision: z.enum(['restocked', 'written_off']),
});
export type RestockDecisionRequest = z.infer<typeof restockDecisionSchema>;

export const adminOrderQuerySchema = z.object({
  status: z.enum(ORDER_STATUSES).optional(),
  email: z.string().trim().toLowerCase().max(254).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});
export type AdminOrderQuery = z.infer<typeof adminOrderQuerySchema>;

export const catalogQuerySchema = z.object({ currency: currencySchema.default('GBP') });

export { MAX_ORDER_LINES };
