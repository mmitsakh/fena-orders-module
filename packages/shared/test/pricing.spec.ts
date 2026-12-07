import cases from './fixtures/pricing-cases.json';
import {
  formatMoney,
  formatOrderNumber,
  grossUp,
  priceBasket,
  PricingInput,
  roundDiv,
} from '../src';

describe('roundDiv (half-up integer rounding)', () => {
  it.each([
    [5, 10, 1],
    [4, 10, 0],
    [15, 10, 2],
    [25, 10, 3],
    [0, 7, 0],
    [-5, 10, -1],
  ])('roundDiv(%i, %i) = %i', (n, d, expected) => {
    expect(roundDiv(n, d)).toBe(expected);
  });

  it('rejects non-integers', () => {
    expect(() => roundDiv(1.5, 2)).toThrow();
  });

  it('grossUp applies the rate in basis points', () => {
    expect(grossUp(1000, 2000)).toBe(1200);
    expect(grossUp(599, 2000)).toBe(719);
    expect(grossUp(699, 2300)).toBe(860);
  });
});

describe('priceBasket fixture cases', () => {
  for (const c of cases as any[]) {
    it(c.name, () => {
      const result = priceBasket(c.input as PricingInput);
      expect(result.available).toBe(true);
      expect(result.totals).toEqual(c.expected);
      if (c.expectedLines) {
        expect(
          result.lines.map((l) => ({
            unitPriceMinor: l.unitPriceMinor,
            lineAmountMinor: l.lineAmountMinor,
            discountMinor: l.discountMinor,
          })),
        ).toEqual(c.expectedLines);
      }
      if (c.expectedCoupons) expect(result.couponDiscounts).toEqual(c.expectedCoupons);
      // Invariants
      const t = result.totals!;
      if (c.input.taxationType === 'NET') {
        expect(t.totalMinor).toBe(t.subtotalMinor - t.discountMinor + t.shippingMinor + t.taxMinor);
      } else {
        expect(t.totalMinor).toBe(t.subtotalMinor - t.discountMinor + t.shippingMinor);
      }
      expect(result.couponDiscounts.reduce((s, d) => s + d.discountMinor, 0)).toBe(t.discountMinor);
    });
  }
});

describe('priceBasket N/A handling', () => {
  it('returns no totals when a line has no price in the current currency', () => {
    const result = priceBasket({
      taxationType: 'GROSS',
      taxRateBps: 2000,
      shippingNetMinor: 0,
      lines: [
        { key: 'priced', unitNetMinor: 1000, quantity: 1, category: null },
        { key: 'missing', unitNetMinor: null, quantity: 1, category: null },
      ],
    });
    expect(result.available).toBe(false);
    expect(result.totals).toBeNull();
    expect(result.lines[0].unitPriceMinor).toBe(1200);
    expect(result.lines[1]).toMatchObject({ available: false, unitPriceMinor: null, lineAmountMinor: null });
  });

  it('an empty basket prices to zero', () => {
    const result = priceBasket({ taxationType: 'NET', taxRateBps: 2000, shippingNetMinor: 0, lines: [] });
    expect(result.totals).toEqual({ subtotalMinor: 0, discountMinor: 0, shippingMinor: 0, taxMinor: 0, totalMinor: 0 });
  });

  it('rejects invalid quantities', () => {
    expect(() =>
      priceBasket({ taxationType: 'NET', taxRateBps: 2000, shippingNetMinor: 0, lines: [{ key: 'a', unitNetMinor: 1, quantity: 0, category: null }] }),
    ).toThrow();
  });
});

describe('same basket, GBP vs EUR prices', () => {
  const base = { taxationType: 'GROSS' as const, shippingNetMinor: 0 };
  it('GB/GBP and IE/EUR price the same product with their own price and rate', () => {
    const gb = priceBasket({ ...base, taxRateBps: 2000, lines: [{ key: 'sofa', unitNetMinor: 74900, quantity: 1, category: 'furniture' }] });
    const ie = priceBasket({ ...base, taxRateBps: 2300, lines: [{ key: 'sofa', unitNetMinor: 86900, quantity: 1, category: 'furniture' }] });
    expect(gb.totals!.totalMinor).toBe(89880);
    expect(gb.totals!.taxMinor).toBe(14980);
    expect(ie.totals!.totalMinor).toBe(106887);
  });
});

describe('formatting helpers', () => {
  it('formats money and N/A', () => {
    expect(formatMoney(123456, 'GBP')).toBe('£1234.56');
    expect(formatMoney(5, 'EUR')).toBe('€0.05');
    expect(formatMoney(null, 'EUR')).toBe('N/A');
  });
  it('formats order numbers', () => {
    expect(formatOrderNumber(123)).toBe('FEN-000123');
  });
});
