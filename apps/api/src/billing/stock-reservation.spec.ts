import {
  checkoutExpiresAt,
  holdDurationMs,
  readReservation,
} from './stock-reservation';

describe('stock reservation', () => {
  it('expires a Stripe session 30 minutes after creation', () => {
    const now = Date.parse('2026-12-14T12:00:00.000Z');
    expect(checkoutExpiresAt(now)).toBe(Math.floor(now / 1000) + 30 * 60);
  });

  it('holds JazzCash stock for 60 minutes and other providers for 30', () => {
    expect(holdDurationMs('jazzcash')).toBe(60 * 60 * 1000);
    expect(holdDurationMs('stripe')).toBe(30 * 60 * 1000);
    expect(holdDurationMs('easypaisa')).toBe(30 * 60 * 1000);
  });

  it('reads reserved lines and ignores a hold without quantities', () => {
    expect(
      readReservation({
        cartId: 'cart1',
        lines: [{ productKey: 'pro_plan', quantity: 2 }],
      }),
    ).toEqual({
      cartId: 'cart1',
      lines: [{ productKey: 'pro_plan', quantity: 2 }],
    });
    expect(readReservation({ cartId: 'cart1', lines: [] })).toBeNull();
  });
});
