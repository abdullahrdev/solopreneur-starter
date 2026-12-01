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
