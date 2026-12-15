import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  NotFoundException,
  Param,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import type { CheckoutRequest, FeaturesResponse } from '@starter/shared';
import { PAYMENT_PROVIDER_IDS } from '@starter/shared';
import { ConfigService } from '@nestjs/config';
import type { Request, Response } from 'express';
import type { Env } from '../config/env.schema';
import {
  enabledOtpChannels,
  enabledPayments,
  resolveFeatureFlags,
} from '../config/features';
import { BillingService, shopperCartPath } from './billing.service';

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
      flags: resolveFeatureFlags({
        FEATURE_RBAC_ADMIN: this.config.get('FEATURE_RBAC_ADMIN', {
          infer: true,
        }),
        FEATURE_OAUTH_GOOGLE: this.config.get('FEATURE_OAUTH_GOOGLE', {
          infer: true,
        }),
        FEATURE_OAUTH_APPLE: this.config.get('FEATURE_OAUTH_APPLE', {
          infer: true,
        }),
        FEATURE_CART: this.config.get('FEATURE_CART', { infer: true }),
        FEATURE_ADMIN_DASHBOARD: this.config.get('FEATURE_ADMIN_DASHBOARD', {
          infer: true,
        }),
      }),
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

  @Get('billing/payments/:id')
  async getPayment(@Param('id') id: string) {
    const payment = await this.billing.getPayment(id);
    if (!payment) {
      throw new NotFoundException('Payment not found');
    }
    return payment;
  }

  @Post('billing/callbacks/jazzcash')
  jazzcashCallback(@Body() body: Record<string, string>, @Res() res: Response) {
    return this.finishProviderReturn(res, 'jazzcash', body ?? {});
  }

  @Post('billing/callbacks/easypaisa')
  easypaisaCallback(
    @Body() body: Record<string, string>,
    @Res() res: Response,
  ) {
    return this.finishProviderReturn(res, 'easypaisa', body ?? {});
  }

  private async finishProviderReturn(
    res: Response,
    provider: 'jazzcash' | 'easypaisa',
    body: Record<string, string>,
  ) {
    let payment: { id: string; status: string } | null = null;
    try {
      const result = await this.billing.handleProviderReturn(provider, body);
      payment = await this.billing.findByProviderRef(
        provider,
        result.providerRef,
      );
    } catch {
      payment = null;
    }
    this.redirectShopper(res, payment);
  }

  private redirectShopper(
    res: Response,
    payment: { id: string; status: string } | null,
  ) {
    const frontend = this.config
      .get('FRONTEND_URL', { infer: true })
      .replace(/\/$/, '');
    res.redirect(
      303,
      `${frontend}${shopperCartPath(payment?.status, payment?.id)}`,
    );
  }
}
