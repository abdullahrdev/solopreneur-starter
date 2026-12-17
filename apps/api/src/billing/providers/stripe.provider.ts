import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Stripe from 'stripe';
import type { CheckoutRequest, CheckoutResponse } from '@starter/shared';
import type { Env } from '../../config/env.schema';
import { checkoutExpiresAt } from '../stock-reservation';
import type {
  CheckoutContext,
  PaymentProvider,
  WebhookResult,
} from './payment-provider';

@Injectable()
export class StripeProvider implements PaymentProvider {
  readonly id = 'stripe' as const;
  private readonly stripe: Stripe;

  constructor(private readonly config: ConfigService<Env, true>) {
    this.stripe = new Stripe(
      this.config.get('STRIPE_SECRET_KEY', { infer: true }) ?? '',
      { apiVersion: '2026-11-18.endive' },
    );
  }

  async createCheckout(
    input: CheckoutRequest,
    context: CheckoutContext,
  ): Promise<CheckoutResponse> {
    const successUrl =
      input.successUrl ??
      `${context.frontendUrl}/cart?checkout=success&paymentId=${context.paymentId}`;
    const cancelUrl =
      input.cancelUrl ??
      `${context.frontendUrl}/cart?checkout=cancelled&paymentId=${context.paymentId}`;

    const session = await this.stripe.checkout.sessions.create({
      mode: 'payment',
      expires_at: checkoutExpiresAt(),
      success_url: successUrl,
      cancel_url: cancelUrl,
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: input.currency.toLowerCase(),
            unit_amount: input.amount,
            product_data: {
              name: input.description ?? 'Payment',
            },
          },
        },
      ],
      metadata: {
        paymentId: context.paymentId,
        userId: input.userId ?? '',
      },
    });

    if (!session.url) {
      throw new Error('Stripe did not return a checkout URL');
    }

    return {
      provider: 'stripe',
      checkoutUrl: session.url,
      paymentId: context.paymentId,
      providerRef: session.id,
    };
  }

  async expireCheckout(
    providerRef: string,
  ): Promise<'complete' | 'expired' | 'unpaid' | 'unknown'> {
    if (!providerRef.startsWith('cs_')) return 'expired';
    try {
      const session = await this.stripe.checkout.sessions.retrieve(providerRef);
      if (session.status === 'complete') return 'complete';
      if (session.status === 'expired') return 'expired';
      try {
        await this.stripe.checkout.sessions.expire(providerRef);
        return 'expired';
      } catch {
        // Stripe will not expire a session in its first 30 minutes.
        return 'unpaid';
      }
    } catch {
      return 'unknown';
    }
  }

  async handleWebhook(
    rawBody: Buffer,
    headers: Record<string, string | string[] | undefined>,
  ): Promise<WebhookResult> {
    const signatureHeader = headers['stripe-signature'];
    const signature = Array.isArray(signatureHeader)
      ? signatureHeader[0]
      : signatureHeader;
    if (!signature) {
      throw new Error('Missing stripe-signature header');
    }

    const secret = this.config.get('STRIPE_WEBHOOK_SECRET', { infer: true });
    if (!secret) {
      throw new Error('STRIPE_WEBHOOK_SECRET is not configured');
    }

    const event = this.stripe.webhooks.constructEvent(
      rawBody,
      signature,
      secret,
    );

    if (event.type === 'checkout.session.completed') {
      const session = event.data.object as Stripe.Checkout.Session;
      return {
        providerRef: session.id,
        status: 'completed',
        metadata: {
          paymentStatus: session.payment_status,
          customerEmail: session.customer_details?.email,
        },
      };
    }

    if (event.type === 'checkout.session.expired') {
      const session = event.data.object as Stripe.Checkout.Session;
      return {
        providerRef: session.id,
        status: 'cancelled',
      };
    }

    return {
      providerRef: event.id,
      status: 'pending',
      metadata: { type: event.type },
    };
  }
}
