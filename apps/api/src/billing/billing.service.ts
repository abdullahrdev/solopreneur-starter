import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import {
  marketForProvider,
  type CheckoutRequest,
  type CheckoutResponse,
  type PaymentProviderId,
} from '@starter/shared';
import type { Env } from '../config/env.schema';
import type { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { BillingRegistry } from './billing.registry';

@Injectable()
export class BillingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: BillingRegistry,
    private readonly config: ConfigService<Env, true>,
  ) {}

  listProviders(): PaymentProviderId[] {
    return this.registry.list();
  }

  async createCheckout(input: CheckoutRequest): Promise<CheckoutResponse> {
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

    const payment = await this.prisma.payment.create({
      data: {
        userId: input.userId,
        provider: input.provider,
        providerRef: `pending_${randomUUID()}`,
        status: 'pending',
        market: marketForProvider(input.provider),
        amount: Math.trunc(input.amount),
        currency: input.currency.toUpperCase(),
        description: input.description,
      },
    });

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
  ) {
    const provider = this.registry.get(providerId);
    if (!provider.handleReturn) {
      throw new BadRequestException(
        `Return handler unavailable for ${providerId}`,
      );
    }
    const result = await provider.handleReturn(payload);
    await this.applyWebhookResult(
      providerId,
      result.providerRef,
      result.status,
      result.metadata,
    );
    return result;
  }

  private async applyWebhookResult(
    provider: PaymentProviderId,
    providerRef: string,
    status: string,
    metadata?: Record<string, unknown>,
  ) {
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
      if (status === 'pending') {
        return;
      }
      throw new NotFoundException(
        `Payment not found for ${provider}/${providerRef}`,
      );
    }

    await this.prisma.payment.update({
      where: { id: payment.id },
      data: {
        status,
        ...(metadata ? { metadata: metadata as Prisma.InputJsonValue } : {}),
      },
    });
  }
}
