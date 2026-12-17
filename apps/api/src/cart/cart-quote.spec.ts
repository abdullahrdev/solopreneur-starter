import { couponIssue, quoteCart, type QuoteCoupon } from './cart-quote';

const now = new Date('2026-06-01T00:00:00.000Z');

function line(unitAmount = 2900, currency = 'usd') {
  return { unitAmount, quantity: 1, currency };
}

function percentCoupon(overrides: Partial<QuoteCoupon> = {}): QuoteCoupon {
  return {
    type: 'PERCENT',
    amount: 10,
    currency: null,
    minSpend: 0,
    active: true,
    expiresAt: null,
    ...overrides,
  };
}

describe('quoteCart', () => {
  it('adds 10% tax when no coupon is stored', () => {
    expect(
      quoteCart({ lines: [line()], couponCode: null, coupon: null, now }),
    ).toMatchObject({
      subtotal: 2900,
      discount: 0,
      tax: 290,
      totalAmount: 3190,
      couponError: null,
    });
  });

  it('discounts a percent coupon before tax', () => {
    expect(
      quoteCart({
        lines: [line()],
        couponCode: 'SAVE10',
        coupon: percentCoupon(),
        now,
      }),
    ).toMatchObject({
      subtotal: 2900,
      discount: 290,
      tax: 261,
      totalAmount: 2871,
      couponError: null,
    });
  });

  it('discounts a fixed amount before tax', () => {
    expect(
      quoteCart({
        lines: [line()],
        couponCode: 'TAKE500',
        coupon: {
          type: 'FIXED',
          amount: 500,
          currency: 'usd',
          minSpend: 2000,
          active: true,
          expiresAt: null,
        },
        now,
      }),
    ).toMatchObject({
      subtotal: 2900,
      discount: 500,
      tax: 240,
      totalAmount: 2640,
      couponError: null,
    });
  });

  it('caps a fixed discount at the subtotal', () => {
    expect(
      quoteCart({
        lines: [line()],
        couponCode: 'TAKE500',
        coupon: {
          type: 'FIXED',
          amount: 5000,
          currency: 'USD',
          minSpend: 0,
          active: true,
          expiresAt: null,
        },
        now,
      }),
    ).toMatchObject({
      discount: 2900,
      tax: 0,
      totalAmount: 0,
      couponError: null,
    });
  });

  it('drops the discount when the stored coupon no longer qualifies', () => {
    const expired = quoteCart({
      lines: [line()],
      couponCode: 'EXPIRED',
      coupon: percentCoupon({
        expiresAt: new Date('2020-01-01T00:00:00.000Z'),
      }),
      now,
    });
    expect(expired.couponError).toBe('Coupon has expired');
    expect(expired.discount).toBe(0);
    expect(expired.tax).toBe(290);
    expect(expired.totalAmount).toBe(3190);

    const inactive = quoteCart({
      lines: [line()],
      couponCode: 'SAVE10',
      coupon: percentCoupon({ active: false }),
      now,
    });
    expect(inactive.couponError).toBe('Coupon is not active');
    expect(inactive.discount).toBe(0);

    const belowMinimum = quoteCart({
      lines: [line(1000)],
      couponCode: 'TAKE500',
      coupon: {
        type: 'FIXED',
        amount: 500,
        currency: 'usd',
        minSpend: 2000,
        active: true,
        expiresAt: null,
      },
      now,
    });
    expect(belowMinimum.couponError).toBe(
      'Cart does not meet the minimum spend for this coupon',
    );
    expect(belowMinimum.discount).toBe(0);
    expect(belowMinimum.tax).toBe(100);
  });

  it('reports an unknown stored code without a discount', () => {
    expect(
      quoteCart({
        lines: [line()],
        couponCode: 'MISSING',
        coupon: null,
        now,
      }).couponError,
    ).toBe('Coupon is invalid');
  });

  it('rejects mixed currencies', () => {
    expect(() =>
      quoteCart({
        lines: [line(2900, 'usd'), line(7900, 'pkr')],
        couponCode: null,
        coupon: null,
        now,
      }),
    ).toThrow('Cart has mixed currencies');
  });
});

describe('couponIssue', () => {
  it('rejects a fixed coupon in another currency', () => {
    expect(
      couponIssue(
        {
          type: 'FIXED',
          amount: 500,
          currency: 'pkr',
          minSpend: 0,
          active: true,
          expiresAt: null,
        },
        2900,
        'usd',
        now,
      ),
    ).toBe('Coupon does not apply to this currency');
  });
});
