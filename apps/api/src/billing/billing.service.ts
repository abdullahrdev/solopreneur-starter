import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import {
  currencyAllowed,
  marketForProvider,
  type CheckoutRequest,
  type CheckoutResponse,
  type PaymentProviderId,
} from '@starter/shared';
import type { Env } from '../config/env.schema';
import type { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { BillingRegistry } from './billing.registry';
import { FxRateService, type UsdToPkrQuote } from './fx-rate.service';
import {
  CHECKOUT_HOLD_MS,
  holdDurationMs,
  readReservation,
  type ReservationMetadata,
} from './stock-reservation';

export function shopperCartPath(status?: string, paymentId?: string): string {
  if (status === 'completed' && paymentId) {
    return `/cart?checkout=success&paymentId=${encodeURIComponent(paymentId)}`;
  }
  return '/cart';
}

type CheckoutWithReservation = CheckoutRequest & {
  reservation?: ReservationMetadata;
};

@Injectable()
export class BillingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: BillingRegistry,
    private readonly config: ConfigService<Env, true>,
    private readonly fxRate: FxRateService,
  ) {}

  listProviders(): PaymentProviderId[] {
    return this.registry.list();
  }

  async renderWalletRedirect(paymentId: string): Promise<string> {
    const payment = await this.prisma.payment.findUnique({
      where: { id: paymentId },
    });
    if (!payment) {
      throw new NotFoundException('Payment not found');
    }
    if (payment.status !== 'pending') {
      throw new BadRequestException('Payment is not pending');
    }
    if (payment.provider !== 'jazzcash' && payment.provider !== 'easypaisa') {
      throw new BadRequestException(
        'Wallet redirect is not available for this payment',
      );
    }
    if (!payment.providerRef || payment.providerRef.startsWith('pending_')) {
      throw new BadRequestException('Wallet checkout is not ready');
    }

    const provider = this.registry.get(payment.provider);
    if (!provider.renderCheckoutForm) {
      throw new BadRequestException(
        'Wallet redirect is not available for this payment',
      );
    }
    return provider.renderCheckoutForm({
      paymentId: payment.id,
      providerRef: payment.providerRef,
      amount: payment.amount,
      currency: payment.currency,
      description: payment.description ?? undefined,
    });
  }

  async releaseExpiredReservations(now = new Date()): Promise<void> {
    const cutoff = new Date(now.getTime() - CHECKOUT_HOLD_MS);
    const stale = await this.prisma.payment.findMany({
      where: { status: 'pending', createdAt: { lt: cutoff } },
    });
    for (const payment of stale) {
      if (!readReservation(payment.metadata)) continue;
      const heldUntil =
        new Date(payment.createdAt).getTime() +
        holdDurationMs(payment.provider);
      if (heldUntil > now.getTime()) continue;
      await this.settleReservation(payment, { restoreUnknown: true });
    }
  }

  async releasePendingForCart(cartId: string): Promise<void> {
    const pending = await this.prisma.payment.findMany({
      where: {
        status: 'pending',
        metadata: { path: ['cartId'], equals: cartId },
      },
    });
    for (const payment of pending) {
      if (payment.providerRef.startsWith('pending_')) continue;
      await this.settleReservation(payment, { restoreUnknown: false });
    }
  }

  async cancelCheckout(paymentId: string, cartId: string): Promise<boolean> {
    const payment = await this.prisma.payment.findUnique({
      where: { id: paymentId },
    });
    if (!payment || payment.status !== 'pending') return false;
    const reservation = readReservation(payment.metadata);
    if (!reservation || reservation.cartId !== cartId) return false;

    const outcome = await this.inspectHold(payment);
    if (outcome === 'complete') {
      await this.markCompletedIfPending(payment.id);
      return false;
    }
    if (outcome === 'unknown') return false;
    return this.releaseIfPending(payment.id);
  }

  async createCheckout(
    input: CheckoutWithReservation,
    options?: { fx?: UsdToPkrQuote | null },
  ): Promise<CheckoutResponse> {
    if (!this.registry.has(input.provider)) {
      throw new BadRequestException(
        `Payment provider not enabled: ${input.provider}`,
      );
    }
    if (!Number.isFinite(input.amount) || input.amount <= 0) {
      throw new BadRequestException(
        'amount must be a positive integer (minor units)',
      );
    }
    if (!input.currency?.trim()) {
      throw new BadRequestException('currency is required');
    }
    const currency = input.currency.trim().toUpperCase();
    if (!currencyAllowed(input.provider, currency)) {
      throw new BadRequestException(
        `Currency ${currency} is not allowed for ${input.provider}`,
      );
    }
    const wallet =
      input.provider === 'jazzcash' || input.provider === 'easypaisa';
    // A PKR charge is already in the wallet currency. The FX quote is present
    // only when the cart converted USD to PKR before calling checkout.
    const fx = wallet ? (options?.fx ?? null) : null;

    const data: Prisma.PaymentUncheckedCreateInput = {
      userId: input.userId,
      provider: input.provider,
      providerRef: `pending_${randomUUID()}`,
      status: 'pending',
      market: marketForProvider(input.provider),
      amount: Math.trunc(input.amount),
      currency,
      description: input.description,
    };
    const metadata: Record<string, unknown> = {};
    if (input.reservation) {
      metadata.cartId = input.reservation.cartId;
      metadata.lines = input.reservation.lines.map((line) => ({
        productKey: line.productKey,
        quantity: line.quantity,
      }));
    }
    if (fx) {
      metadata.usdToPkrRate = fx.rate;
      metadata.usdToPkrRateSource = fx.source;
      metadata.usdToPkrRateAsOf = fx.asOf;
    }
    if (Object.keys(metadata).length > 0) {
      data.metadata = metadata as Prisma.InputJsonValue;
    }

    const payment = await this.prisma.payment.create({ data });

    const provider = this.registry.get(input.provider);
    const frontendUrl = this.config.get('FRONTEND_URL', { infer: true });

    try {
      const result = await provider.createCheckout(input, {
        paymentId: payment.id,
        frontendUrl,
      });

      await this.prisma.payment.update({
        where: { id: payment.id },
        data: { providerRef: result.providerRef },
      });

      return result;
    } catch (error) {
      await this.prisma.payment.update({
        where: { id: payment.id },
        data: { status: 'failed' },
      });
      throw error;
    }
  }

  async handleStripeWebhook(
    rawBody: Buffer,
    headers: Record<string, string | string[] | undefined>,
  ) {
    const provider = this.registry.get('stripe');
    if (!provider.handleWebhook) {
      throw new BadRequestException('Stripe webhook handler unavailable');
    }
    const result = await provider.handleWebhook(rawBody, headers);
    await this.applyWebhookResult(
      'stripe',
      result.providerRef,
      result.status,
      result.metadata,
    );
    return { received: true };
  }

  async handleProviderReturn(
    providerId: PaymentProviderId,
    payload: Record<string, string>,
  ): Promise<{ paymentId: string; status: string }> {
    const provider = this.registry.get(providerId);
    if (!provider.handleReturn) {
      throw new BadRequestException(
        `Return handler unavailable for ${providerId}`,
      );
    }
    const result = await provider.handleReturn(payload);
    const paymentId = await this.applyWebhookResult(
      providerId,
      result.providerRef,
      result.status,
      result.metadata,
      providerId === 'jazzcash'
        ? { amount: result.amount, currency: result.currency }
        : undefined,
    );
    if (!paymentId) {
      throw new NotFoundException(
        `Payment not found for ${providerId}/${result.providerRef}`,
      );
    }
    return { paymentId, status: result.status };
  }

  walletBrowserReturnUrl(paymentId: string, status: string): string | null {
    const frontend = this.config.get('FRONTEND_URL', { infer: true });
    const base = new URL(frontend);
    if (status === 'completed') {
      const url = new URL('/cart', base);
      url.searchParams.set('checkout', 'success');
      url.searchParams.set('paymentId', paymentId);
      return url.toString();
    }
    if (status === 'failed' || status === 'cancelled') {
      const url = new URL('/cart', base);
      url.searchParams.set('checkout', 'cancelled');
      url.searchParams.set('paymentId', paymentId);
      return url.toString();
    }
    return null;
  }

  async getPayment(id: string) {
    const payment = await this.prisma.payment.findUnique({ where: { id } });
    if (!payment) return null;
    return {
      id: payment.id,
      status: payment.status,
      provider: payment.provider,
    };
  }

  async findByProviderRef(provider: PaymentProviderId, providerRef: string) {
    if (!providerRef) return null;
    const payment = await this.prisma.payment.findUnique({
      where: { provider_providerRef: { provider, providerRef } },
    });
    if (!payment) return null;
    return {
      id: payment.id,
      status: payment.status,
      provider: payment.provider,
    };
  }

  private async applyWebhookResult(
    provider: PaymentProviderId,
    providerRef: string,
    status: string,
    metadata?: Record<string, unknown>,
    settlement?: { amount?: number; currency?: string },
  ): Promise<string | null> {
    if (!providerRef) {
      throw new BadRequestException('Missing provider reference');
    }

    const payment = await this.prisma.payment.findUnique({
      where: {
        provider_providerRef: { provider, providerRef },
      },
    });

    if (!payment) {
      // Stripe may send events we don't track; ignore quietly for unknown pending types
      if (provider === 'stripe' && status === 'pending') {
        return null;
      }
      throw new NotFoundException(
        `Payment not found for ${provider}/${providerRef}`,
      );
    }

    if (settlement) {
      const currency = settlement.currency?.trim().toUpperCase();
      if (
        settlement.amount === undefined ||
        !currency ||
        settlement.amount !== payment.amount ||
        currency !== (payment.currency ?? '').toUpperCase() ||
        providerRef !== payment.providerRef
      ) {
        throw new BadRequestException(
          'Payment callback does not match the stored payment',
        );
      }
    }

    if (status === 'failed' || status === 'cancelled') {
      await this.releaseIfPending(payment.id, status, metadata);
      return payment.id;
    }

    if (status === 'completed') {
      await this.markCompletedIfPending(payment.id, metadata);
      return payment.id;
    }

    if (payment.status !== 'pending') return payment.id;

    await this.prisma.payment.updateMany({
      where: { id: payment.id, status: 'pending' },
      data: {
        status,
        ...(metadata
          ? { metadata: this.mergedMetadata(payment.metadata, metadata) }
          : {}),
      },
    });
    return payment.id;
  }

  private async inspectHold(payment: {
    provider: string;
    providerRef: string;
  }): Promise<'complete' | 'expired' | 'unpaid' | 'unknown'> {
    if (
      payment.provider !== 'stripe' ||
      !payment.providerRef.startsWith('cs_')
    ) {
      return 'expired';
    }
    const provider = this.registry.has('stripe')
      ? this.registry.get('stripe')
      : undefined;
    if (!provider?.expireCheckout) return 'expired';
    return provider.expireCheckout(payment.providerRef);
  }

  private async settleReservation(
    payment: {
      id: string;
      provider: string;
      providerRef: string;
    },
    options: { restoreUnknown: boolean },
  ) {
    const outcome = await this.inspectHold(payment);
    if (outcome === 'complete') {
      await this.markCompletedIfPending(payment.id);
      return;
    }
    if (outcome === 'unknown' && !options.restoreUnknown) return;
    await this.releaseIfPending(payment.id);
  }

  private async releaseIfPending(
    paymentId: string,
    terminalStatus: 'failed' | 'cancelled' = 'cancelled',
    metadata?: Record<string, unknown>,
  ): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.payment.findUnique({
        where: { id: paymentId },
      });
      const claimed = await tx.payment.updateMany({
        where: { id: paymentId, status: 'pending' },
        data: {
          status: terminalStatus,
          ...(metadata
            ? {
                metadata: this.mergedMetadata(
                  existing?.metadata ?? null,
                  metadata,
                ),
              }
            : {}),
        },
      });
      if (claimed.count !== 1) return false;

      const reservation = readReservation(existing?.metadata);
      if (!reservation) return true;

      for (const line of reservation.lines) {
        await tx.product.updateMany({
          where: { key: line.productKey },
          data: { stock: { increment: line.quantity } },
        });
      }
      return true;
    });
  }

  private async markCompletedIfPending(
    paymentId: string,
    metadata?: Record<string, unknown>,
  ) {
    await this.prisma.$transaction(async (tx) => {
      const payment = await tx.payment.findUnique({
        where: { id: paymentId },
      });
      if (!payment || payment.status !== 'pending') return;

      const claimed = await tx.payment.updateMany({
        where: { id: paymentId, status: 'pending' },
        data: {
          status: 'completed',
          ...(metadata
            ? { metadata: this.mergedMetadata(payment.metadata, metadata) }
            : {}),
        },
      });
      if (claimed.count !== 1) return;

      const reservation = readReservation(payment.metadata);
      if (!reservation) return;
      await tx.cartItem.deleteMany({
        where: { cartId: reservation.cartId },
      });
    });
  }

  private mergedMetadata(
    existing: Prisma.JsonValue,
    incoming: Record<string, unknown>,
  ): Prisma.InputJsonValue {
    const base =
      existing && typeof existing === 'object' && !Array.isArray(existing)
        ? existing
        : {};
    return { ...base, ...incoming } as Prisma.InputJsonValue;
  }
}
