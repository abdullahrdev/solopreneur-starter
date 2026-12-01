import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  Post,
  Req,
} from '@nestjs/common';
import type { CheckoutRequest, FeaturesResponse } from '@starter/shared';
import { PAYMENT_PROVIDER_IDS } from '@starter/shared';
import { ConfigService } from '@nestjs/config';
import type { Request } from 'express';
import type { Env } from '../config/env.schema';
import { enabledOtpChannels, enabledPayments } from '../config/features';
import { BillingService } from './billing.service';

@Controller()
export class BillingController {
  constructor(
    private readonly billing: BillingService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  @Get('features')
  getFeatures(): FeaturesResponse {
    return {
      paymentProviders: enabledPayments(
        this.config.get('PAYMENT_PROVIDERS', { infer: true }),
      ),
      otpChannels: enabledOtpChannels(
        this.config.get('OTP_CHANNELS', { infer: true }),
      ),
    };
  }

  @Get('billing/providers')
  listProviders() {
    return { providers: this.billing.listProviders() };
  }

  @Post('billing/checkout')
  createCheckout(@Body() body: CheckoutRequest) {
    if (!body?.provider || !PAYMENT_PROVIDER_IDS.includes(body.provider)) {
      throw new BadRequestException('Invalid provider');
    }
    return this.billing.createCheckout(body);
  }

  @Post('billing/webhooks/stripe')
  stripeWebhook(
    @Req() req: Request & { rawBody?: Buffer },
    @Headers() headers: Record<string, string | string[] | undefined>,
  ) {
    const rawBody = req.rawBody;
    if (!rawBody) {
      throw new BadRequestException('Raw body required for Stripe webhooks');
    }
    return this.billing.handleStripeWebhook(rawBody, headers);
  }

  @Post('billing/callbacks/jazzcash')
  jazzcashCallback(@Body() body: Record<string, string>) {
    return this.billing.handleProviderReturn('jazzcash', body ?? {});
  }

  @Post('billing/callbacks/easypaisa')
  easypaisaCallback(@Body() body: Record<string, string>) {
    return this.billing.handleProviderReturn('easypaisa', body ?? {});
  }
}
