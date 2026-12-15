import { ConfigService } from '@nestjs/config';
import { JazzCashProvider } from './jazzcash.provider';

describe('JazzCashProvider', () => {
  const config = {
    get: jest.fn((key: string) => {
      const values: Record<string, string> = {
        JAZZCASH_MERCHANT_ID: 'merchant',
        JAZZCASH_PASSWORD: 'password',
        JAZZCASH_INTEGRITY_SALT: 'salt',
        JAZZCASH_RETURN_URL: 'http://localhost:3001/billing/callbacks/jazzcash',
      };
      return values[key];
    }),
  } as unknown as ConfigService;

  const provider = new JazzCashProvider(config);

  it('matches the JazzCash v4.2 section 14.2 sample HMAC', () => {
    const hash = provider.computeHash(
      {
        pp_OrderInfo: 'A48cvE28',
        pp_MerchantID: 'MER123',
        pp_Amount: '2995',
        pp_SecureHash: 'ignored',
      },
      '0F5DD14AE2',
    );
    expect(hash).toBe(
      'c7689cda7474eb1adcd343fd0c0b676bad0ba66361cc46db589bdb0da4c1c867',
    );
  });

  it('rejects a non-PKR checkout and keeps credentials out of the redirect URL', async () => {
    await expect(
      provider.createCheckout(
        {
          provider: 'jazzcash',
          amount: 2900,
          currency: 'usd',
        },
        { paymentId: 'pay_1', frontendUrl: 'http://localhost:3000' },
      ),
    ).rejects.toThrow('Currency USD is not allowed for jazzcash');

    const checkout = await provider.createCheckout(
      {
        provider: 'jazzcash',
        amount: 10000,
        currency: 'pkr',
      },
      { paymentId: 'pay_1', frontendUrl: 'http://localhost:3000' },
    );
    expect(checkout.checkoutUrl).toBe(
      'http://localhost:3001/billing/redirect/pay_1',
    );
    expect(checkout.checkoutUrl).not.toContain('password');
    expect(checkout.checkoutUrl).not.toContain('salt');

    const html = provider.renderCheckoutForm({
      paymentId: 'pay_1',
      providerRef: checkout.providerRef,
      amount: 10000,
      currency: 'PKR',
    });
    expect(html.startsWith('<!DOCTYPE html>')).toBe(true);
    expect(html).toContain('value="PKR"');
    expect(html).toContain('value="10000"');
    expect(html).toContain('sandbox.jazzcash.com.pk');
    expect(html).not.toContain('data:text/html');
  });

  function signed(fields: Record<string, string>) {
    return {
      ...fields,
      pp_SecureHash: provider.computeHash(fields, 'salt'),
    };
  }

  it('accepts a callback whose hash matches the v4.2 HMAC', async () => {
    const result = await provider.handleReturn(
      signed({
        pp_TxnRefNo: 'JC123',
        pp_ResponseCode: '000',
        pp_Amount: '10000',
        pp_TxnCurrency: 'PKR',
      }),
    );
    expect(result).toMatchObject({
      providerRef: 'JC123',
      status: 'completed',
      amount: 10000,
      currency: 'PKR',
    });
  });

  it('rejects a missing hash, a bad hash, and a different-length hash', async () => {
    const fields = {
      pp_TxnRefNo: 'JC123',
      pp_ResponseCode: '000',
      pp_Amount: '10000',
      pp_TxnCurrency: 'PKR',
    };
    await expect(provider.handleReturn(fields)).rejects.toThrow(
      'Invalid JazzCash secure hash',
    );
    await expect(
      provider.handleReturn({ ...signed(fields), pp_SecureHash: 'deadbeef' }),
    ).rejects.toThrow('Invalid JazzCash secure hash');
    await expect(
      provider.handleReturn({ ...signed(fields), pp_SecureHash: 'aa' }),
    ).rejects.toThrow('Invalid JazzCash secure hash');
  });

  it('maps documented success, cancel, pending, and failure codes', async () => {
    const base = {
      pp_TxnRefNo: 'JC123',
      pp_Amount: '10000',
      pp_TxnCurrency: 'pkr',
    };
    await expect(
      provider.handleReturn(signed({ ...base, pp_ResponseCode: '112' })),
    ).resolves.toMatchObject({ status: 'cancelled', currency: 'PKR' });
    await expect(
      provider.handleReturn(signed({ ...base, pp_ResponseCode: '410' })),
    ).resolves.toMatchObject({ status: 'cancelled' });
    await expect(
      provider.handleReturn(signed({ ...base, pp_ResponseCode: '157' })),
    ).resolves.toMatchObject({ status: 'pending' });
    await expect(
      provider.handleReturn(signed({ ...base, pp_ResponseCode: '200' })),
    ).resolves.toMatchObject({ status: 'completed' });
    await expect(
      provider.handleReturn(signed({ ...base, pp_ResponseCode: '131' })),
    ).resolves.toMatchObject({ status: 'refunded' });
    await expect(
      provider.handleReturn(signed({ ...base, pp_ResponseCode: '999' })),
    ).resolves.toMatchObject({ status: 'failed' });
  });
});
