import { DomainError } from '../src/domain/errors';
import { makeWorld } from './helpers';

describe('sign-in (simulated, email only)', () => {
  it('trims and ignores case', async () => {
    const { domain } = makeWorld();
    const res = await domain.auth.signIn('  ANN@Example.COM ');
    expect(res.customer.id).toBe('cust-ann');
    expect(res.customer.addresses).toHaveLength(2);
    expect(domain.auth.verifyToken(res.token)).toBe('cust-ann');
  });

  it("returns the customer in the brief's shape: deliveryCountry, orderCurrency, discountCoupons", async () => {
    const { domain } = makeWorld();
    const me = await domain.auth.me('cust-ann');
    expect(me).toMatchObject({ deliveryCountry: 'GB', orderCurrency: 'GBP', completedOrdersCount: 0, abandonedOrdersCount: 0 });
    expect(me.discountCoupons).toEqual([{ code: 'ANN25', expired: false, discountPercentage: 25, category: null }]);
    expect((await domain.auth.me('cust-ben')).discountCoupons).toEqual([]);
  });

  it.each(['nobody@example.com', 'not-an-email', '', 'ann@example.co'])(
    'returns the same generic error for %p',
    async (email) => {
      const { domain } = makeWorld();
      const err = await domain.auth.signIn(email).catch((e) => e);
      expect(err).toBeInstanceOf(DomainError);
      expect(err.code).toBe('INVALID_CREDENTIALS');
      expect(err.message).toBe('Invalid login credentials');
      expect(err.httpStatus).toBe(401);
    },
  );

  it('rejects forged or malformed tokens', () => {
    const { domain } = makeWorld();
    const token = domain.auth.issueToken('cust-ann');
    expect(domain.auth.verifyToken(token.replace('cust-ann', 'cust-ben'))).toBeNull();
    expect(domain.auth.verifyToken('cust-ben.abc')).toBeNull();
    expect(domain.auth.verifyToken('garbage')).toBeNull();
    expect(domain.auth.verifyToken(undefined)).toBeNull();
  });
});
