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

  it('computes a stable HMAC hash', () => {
    const fields = {
      pp_Amount: '10000',
      pp_MerchantID: 'merchant',
      pp_TxnRefNo: 'JC123',
      pp_SecureHash: 'ignore-me',
    };
    const hash = provider.computeHash(fields, 'salt');
    expect(hash).toHaveLength(64);
    expect(provider.computeHash(fields, 'salt')).toBe(hash);
  });

  it('rejects return payloads with bad hash', async () => {
    await expect(
      provider.handleReturn({
        pp_TxnRefNo: 'JC123',
        pp_ResponseCode: '000',
        pp_SecureHash: 'deadbeef',
      }),
    ).rejects.toThrow(/Invalid JazzCash/);
  });
});
