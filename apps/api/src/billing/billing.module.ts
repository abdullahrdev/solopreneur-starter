import { Module } from '@nestjs/common';
import { BillingController } from './billing.controller';
import { BillingRegistry } from './billing.registry';
import { BillingService } from './billing.service';
import { FxRateService } from './fx-rate.service';
import { EasyPaisaProvider } from './providers/easypaisa.provider';
import { JazzCashProvider } from './providers/jazzcash.provider';
import { StripeProvider } from './providers/stripe.provider';

@Module({
  controllers: [BillingController],
  providers: [
    BillingService,
    BillingRegistry,
    FxRateService,
    StripeProvider,
    JazzCashProvider,
    EasyPaisaProvider,
  ],
  exports: [BillingService, BillingRegistry, FxRateService],
})
export class BillingModule {}
