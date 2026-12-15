export const TAX_RATE_PERCENT = 10;

export interface QuoteLine {
  unitAmount: number;
  quantity: number;
  currency: string;
}

export interface QuoteCoupon {
  type: 'PERCENT' | 'FIXED';
  amount: number;
  currency: string | null;
  minSpend: number;
  active: boolean;
  expiresAt: Date | null;
}

export interface CartQuote {
  subtotal: number;
  discount: number;
  tax: number;
  totalAmount: number;
  currency: string;
  couponError: string | null;
}

export function quoteCart(input: {
  lines: QuoteLine[];
  couponCode: string | null;
  coupon: QuoteCoupon | null;
  now?: Date;
}): CartQuote {
  const currencies = new Set(
    input.lines.map((line) => line.currency.toLowerCase()),
  );
  if (currencies.size > 1) {
    throw new Error('Cart has mixed currencies');
  }

  const currency = input.lines[0]?.currency ?? 'usd';
  const subtotal = input.lines.reduce(
    (sum, line) => sum + line.unitAmount * line.quantity,
    0,
  );
  const now = input.now ?? new Date();
  let discount = 0;
  let couponError: string | null = null;

  if (input.couponCode) {
    if (!input.coupon) {
      couponError = 'Coupon is invalid';
    } else {
      couponError = couponIssue(input.coupon, subtotal, currency, now);
      if (!couponError) {
        discount =
          input.coupon.type === 'PERCENT'
            ? Math.round((subtotal * input.coupon.amount) / 100)
            : input.coupon.amount;
        discount = Math.min(Math.max(discount, 0), subtotal);
      }
    }
  }

  const taxable = subtotal - discount;
  const tax = Math.round((taxable * TAX_RATE_PERCENT) / 100);

  return {
    subtotal,
    discount,
    tax,
    totalAmount: taxable + tax,
    currency,
    couponError,
  };
}

export function couponIssue(
  coupon: QuoteCoupon,
  subtotal: number,
  currency: string,
  now: Date,
): string | null {
  if (!coupon.active) return 'Coupon is not active';
  if (coupon.expiresAt && coupon.expiresAt.getTime() <= now.getTime()) {
    return 'Coupon has expired';
  }
  if (subtotal < coupon.minSpend) {
    return 'Cart does not meet the minimum spend for this coupon';
  }
  if (
    coupon.type === 'FIXED' &&
    coupon.currency?.toLowerCase() !== currency.toLowerCase()
  ) {
    return 'Coupon does not apply to this currency';
  }
  return null;
}
