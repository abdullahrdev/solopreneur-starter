import { ConfigService } from '@nestjs/config';
import { BillingRegistry } from './billing.registry';
import { EasyPaisaProvider } from './providers/easypaisa.provider';
import { JazzCashProvider } from './providers/jazzcash.provider';
import { StripeProvider } from './providers/stripe.provider';

describe('BillingRegistry', () => {
  it('registers only enabled providers', () => {
    const config = {
      get: jest.fn(() => 'stripe,easypaisa'),
    } as unknown as ConfigService;

    const stripe = { id: 'stripe' } as StripeProvider;
    const jazzcash = { id: 'jazzcash' } as JazzCashProvider;
    const easypaisa = { id: 'easypaisa' } as EasyPaisaProvider;

    const registry = new BillingRegistry(config, stripe, jazzcash, easypaisa);
    registry.onModuleInit();

    expect(registry.list()).toEqual(['stripe', 'easypaisa']);
    expect(registry.has('jazzcash')).toBe(false);
    expect(registry.get('stripe')).toBe(stripe);
  });
});
