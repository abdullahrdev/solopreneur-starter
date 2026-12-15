import type {
  CheckoutRequest,
  CheckoutResponse,
  PaymentProviderId,
} from '@starter/shared';

export interface CheckoutContext {
  paymentId: string;
  frontendUrl: string;
}

export interface WalletFormInput {
  paymentId: string;
  providerRef: string;
  amount: number;
  currency: string;
  description?: string;
}

export interface WebhookResult {
  providerRef: string;
  status: 'pending' | 'completed' | 'failed' | 'cancelled' | 'refunded';
  metadata?: Record<string, unknown>;
  /** Minor units from a verified wallet callback. Stripe webhooks omit this. */
  amount?: number;
  currency?: string;
}

export interface PaymentProvider {
  readonly id: PaymentProviderId;
  createCheckout(
    input: CheckoutRequest,
    context: CheckoutContext,
  ): Promise<CheckoutResponse>;
  handleWebhook?(
    rawBody: Buffer,
    headers: Record<string, string | string[] | undefined>,
  ): Promise<WebhookResult>;
  handleReturn?(payload: Record<string, string>): Promise<WebhookResult>;
  /**
   * Inspect an open Checkout Session.
   * `complete` means the customer already paid.
   * `unpaid` means the session is still open and Stripe would not expire it.
   * `unknown` means Stripe could not be reached.
   */
  expireCheckout?(
    providerRef: string,
  ): Promise<'complete' | 'expired' | 'unpaid' | 'unknown'>;
  /** HTML auto-post form. Credentials stay in the form body, never in the URL. */
  renderCheckoutForm?(input: WalletFormInput): string;
}
