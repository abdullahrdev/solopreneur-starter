import { Injectable, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { PaymentProviderId } from '@starter/shared';
import type { Env } from '../config/env.schema';
import { enabledPayments } from '../config/features';
import type { PaymentProvider } from './providers/payment-provider';
import { StripeProvider } from './providers/stripe.provider';
import { JazzCashProvider } from './providers/jazzcash.provider';
import { EasyPaisaProvider } from './providers/easypaisa.provider';

@Injectable()
export class BillingRegistry implements OnModuleInit {
  private readonly providers = new Map<PaymentProviderId, PaymentProvider>();

  constructor(
    private readonly config: ConfigService<Env, true>,
    private readonly stripe: StripeProvider,
    private readonly jazzcash: JazzCashProvider,
    private readonly easypaisa: EasyPaisaProvider,
  ) {}

  onModuleInit() {
    const enabled = enabledPayments(
      this.config.get('PAYMENT_PROVIDERS', { infer: true }),
    );
    const all: PaymentProvider[] = [this.stripe, this.jazzcash, this.easypaisa];
    for (const provider of all) {
      if (enabled.includes(provider.id)) {
        this.providers.set(provider.id, provider);
      }
    }
  }

  list(): PaymentProviderId[] {
    return [...this.providers.keys()];
  }

  get(id: PaymentProviderId): PaymentProvider {
    const provider = this.providers.get(id);
    if (!provider) {
      throw new Error(`Payment provider not enabled: ${id}`);
    }
    return provider;
  }

  has(id: PaymentProviderId): boolean {
    return this.providers.has(id);
  }
}
