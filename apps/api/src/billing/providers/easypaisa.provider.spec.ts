import { ConfigService } from '@nestjs/config';
import { EasyPaisaProvider } from './easypaisa.provider';

describe('EasyPaisaProvider', () => {
  const values: Record<string, string> = {
    EASYPAISA_STORE_ID: 'store',
    EASYPAISA_HASH_KEY: 'hash-key-secret',
    EASYPAISA_RETURN_URL: 'http://localhost:3001/billing/callbacks/easypaisa',
    EASYPAISA_POST_URL: 'https://sandbox.example/easypay/Index.jsf',
  };
  const config = {
    get: jest.fn((key: string) => values[key]),
  } as unknown as ConfigService;
  const provider = new EasyPaisaProvider(config);

  it('rejects a non-PKR checkout', async () => {
    await expect(
      provider.createCheckout(
        { provider: 'easypaisa', amount: 2900, currency: 'usd' },
        { paymentId: 'pay_1', frontendUrl: 'http://localhost:3000' },
      ),
    ).rejects.toThrow('Currency USD is not allowed for easypaisa');
  });

  it('requires EASYPAISA_POST_URL and does not fall back to production', async () => {
    values.EASYPAISA_POST_URL = '';
    await expect(
      provider.createCheckout(
        { provider: 'easypaisa', amount: 50000, currency: 'pkr' },
        { paymentId: 'pay_1', frontendUrl: 'http://localhost:3000' },
      ),
    ).rejects.toThrow('EasyPaisa is not fully configured');
    values.EASYPAISA_POST_URL = 'https://sandbox.example/easypay/Index.jsf';
  });

  it('returns a redirect URL that does not carry the hash key', async () => {
    const checkout = await provider.createCheckout(
      { provider: 'easypaisa', amount: 50000, currency: 'PKR' },
      { paymentId: 'pay_1', frontendUrl: 'http://localhost:3000' },
    );
    expect(checkout.checkoutUrl).toBe(
      'http://localhost:3001/billing/redirect/pay_1',
    );
    expect(checkout.checkoutUrl).not.toContain('hash-key-secret');
    expect(checkout.checkoutUrl).not.toContain('easypaisa.com.pk');

    const html = provider.renderCheckoutForm({
      paymentId: 'pay_1',
      providerRef: checkout.providerRef,
      amount: 50000,
      currency: 'PKR',
    });
    expect(html.startsWith('<!DOCTYPE html>')).toBe(true);
    expect(html).toContain('https://sandbox.example/easypay/Index.jsf');
    expect(html).not.toContain('hash-key-secret');
    expect(html).not.toContain('data:text/html');
  });
});
