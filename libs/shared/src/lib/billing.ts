export type PaymentProviderId = 'stripe' | 'jazzcash' | 'easypaisa';

export type PaymentMarket = 'international' | 'pakistan';

export type PaymentStatus =
  | 'pending'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'refunded';

export interface CheckoutRequest {
  provider: PaymentProviderId;
  amount: number;
  currency: string;
  description?: string;
  userId?: string;
  successUrl?: string;
  cancelUrl?: string;
}

export interface CheckoutResponse {
  provider: PaymentProviderId;
  checkoutUrl: string;
  paymentId: string;
  providerRef: string;
}

export const PAYMENT_PROVIDER_IDS: PaymentProviderId[] = [
  'stripe',
  'jazzcash',
  'easypaisa',
];

export function marketForProvider(provider: PaymentProviderId): PaymentMarket {
  return provider === 'stripe' ? 'international' : 'pakistan';
}

/** Currencies a provider may charge. Catalog USD converts into PKR for wallets. */
export const PROVIDER_CURRENCIES: Record<PaymentProviderId, readonly string[]> =
  {
    stripe: ['usd'],
    jazzcash: ['pkr'],
    easypaisa: ['pkr'],
  };

export interface PayableQuote {
  subtotal: number;
  discount: number;
  tax: number;
  totalAmount: number;
  currency: string;
}

export function currencyAllowed(
  provider: PaymentProviderId,
  currency: string,
): boolean {
  const code = currency.trim().toLowerCase();
  return PROVIDER_CURRENCIES[provider].includes(code);
}

/**
 * PKR rupees per 1 USD. Empty, non-numeric, and non-positive values are rejected.
 * `1e2` and hex strings are rejected so env typos cannot become a rate.
 */
export function parseUsdToPkrRate(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value > 0 ? value : null;
  }
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!/^\d+(?:\.\d+)?$/.test(trimmed)) return null;
  const rate = Number(trimmed);
  return Number.isFinite(rate) && rate > 0 ? rate : null;
}

/**
 * Charge a finished catalog quote in the provider currency.
 * PKR totals are `round(subtotal) - round(discount) + round(tax)`, not a
 * separate rounding of the catalog total, so fractional rates stay consistent.
 */
export function payableForProvider(
  quote: PayableQuote,
  provider: PaymentProviderId,
  rate: number | null,
): PayableQuote {
  if (currencyAllowed(provider, quote.currency)) {
    return { ...quote };
  }

  const catalog = quote.currency.trim().toLowerCase();
  if (catalog === 'usd' && PROVIDER_CURRENCIES[provider].includes('pkr')) {
    if (rate === null || !Number.isFinite(rate) || rate <= 0) {
      throw new Error('USD_TO_PKR_RATE must be a positive number');
    }
    const subtotal = Math.round(quote.subtotal * rate);
    const discount = Math.round(quote.discount * rate);
    const tax = Math.round(quote.tax * rate);
    return {
      subtotal,
      discount,
      tax,
      totalAmount: subtotal - discount + tax,
      currency: 'pkr',
    };
  }

  throw new Error(`Currency ${catalog} is not allowed for ${provider}`);
}
