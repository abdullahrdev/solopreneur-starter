import { parseEnv } from './env.schema';

const base = {
  DATABASE_URL: 'postgresql://starter:starter@localhost:5432/starter',
  NODE_ENV: 'development' as const,
  JWT_SECRET: 'test-jwt-secret-key',
};

describe('envSchema', () => {
  it('allows stripe without secrets in development', () => {
    const env = parseEnv({
      ...base,
      PAYMENT_PROVIDERS: 'stripe',
      OTP_CHANNELS: '',
    });
    expect(env.PAYMENT_PROVIDERS).toBe('stripe');
  });

  it('allows stripe without secrets in test env', () => {
    const env = parseEnv({
      ...base,
      NODE_ENV: 'test',
      PAYMENT_PROVIDERS: 'stripe',
      OTP_CHANNELS: '',
    });
    expect(env.PAYMENT_PROVIDERS).toBe('stripe');
  });

  it('requires stripe secrets in production', () => {
    expect(() =>
      parseEnv({
        ...base,
        NODE_ENV: 'production',
        PAYMENT_PROVIDERS: 'stripe',
        OTP_CHANNELS: '',
      }),
    ).toThrow(/STRIPE_SECRET_KEY/);
  });

  it('requires twilio secrets in production when whatsapp is enabled', () => {
    expect(() =>
      parseEnv({
        ...base,
        NODE_ENV: 'production',
        PAYMENT_PROVIDERS: '',
        OTP_CHANNELS: 'whatsapp',
      }),
    ).toThrow(/TWILIO_ACCOUNT_SID/);
  });

  it('allows email otp without resend in development', () => {
    const env = parseEnv({
      ...base,
      PAYMENT_PROVIDERS: '',
      OTP_CHANNELS: 'email',
    });
    expect(env.OTP_CHANNELS).toBe('email');
  });

  it('requires resend in production when email otp is enabled', () => {
    expect(() =>
      parseEnv({
        ...base,
        NODE_ENV: 'production',
        PAYMENT_PROVIDERS: '',
        OTP_CHANNELS: 'email',
      }),
    ).toThrow(/RESEND_API_KEY/);
  });

  it('accepts fully configured stripe + email', () => {
    const env = parseEnv({
      ...base,
      PAYMENT_PROVIDERS: 'stripe',
      OTP_CHANNELS: 'email',
      STRIPE_SECRET_KEY: 'sk_test',
      STRIPE_WEBHOOK_SECRET: 'whsec',
      RESEND_API_KEY: 're_test',
      EMAIL_FROM: 'test@example.com',
    });
    expect(env.STRIPE_SECRET_KEY).toBe('sk_test');
  });

  it('allows production stripe without a usd to pkr rate', () => {
    const env = parseEnv({
      ...base,
      NODE_ENV: 'production',
      PAYMENT_PROVIDERS: 'stripe',
      OTP_CHANNELS: '',
      STRIPE_SECRET_KEY: 'sk_test',
      STRIPE_WEBHOOK_SECRET: 'whsec',
    });
    expect(env.PAYMENT_PROVIDERS).toBe('stripe');
    expect(env.USD_TO_PKR_RATE).toBeUndefined();
  });

  it('requires a positive usd to pkr rate in production when a wallet is enabled', () => {
    expect(() =>
      parseEnv({
        ...base,
        NODE_ENV: 'production',
        PAYMENT_PROVIDERS: 'jazzcash',
        OTP_CHANNELS: '',
        JAZZCASH_MERCHANT_ID: 'merchant',
        JAZZCASH_PASSWORD: 'password',
        JAZZCASH_INTEGRITY_SALT: 'salt',
        JAZZCASH_RETURN_URL: 'http://localhost:3001/billing/callbacks/jazzcash',
      }),
    ).toThrow(/USD_TO_PKR_RATE/);
  });

  it('requires the easypaisa post url in production', () => {
    expect(() =>
      parseEnv({
        ...base,
        NODE_ENV: 'production',
        PAYMENT_PROVIDERS: 'easypaisa',
        OTP_CHANNELS: '',
        EASYPAISA_STORE_ID: 'store',
        EASYPAISA_HASH_KEY: 'hash',
        EASYPAISA_RETURN_URL:
          'http://localhost:3001/billing/callbacks/easypaisa',
        USD_TO_PKR_RATE: '280',
      }),
    ).toThrow(/EASYPAISA_POST_URL/);
  });

  it('rejects an invalid usd to pkr rate', () => {
    expect(() =>
      parseEnv({
        ...base,
        PAYMENT_PROVIDERS: 'stripe',
        OTP_CHANNELS: '',
        USD_TO_PKR_RATE: 'abc',
      }),
    ).toThrow(/USD_TO_PKR_RATE must be a positive number/);
  });

  it('allows a wallet without a rate in development', () => {
    const env = parseEnv({
      ...base,
      PAYMENT_PROVIDERS: 'easypaisa',
      OTP_CHANNELS: '',
    });
    expect(env.USD_TO_PKR_RATE).toBeUndefined();
  });

  it('requires AUTH_GOOGLE_ID in production when Google OAuth is enabled', () => {
    expect(() =>
      parseEnv({
        ...base,
        NODE_ENV: 'production',
        PAYMENT_PROVIDERS: '',
        OTP_CHANNELS: '',
        FEATURE_OAUTH_GOOGLE: 'true',
      }),
    ).toThrow(/AUTH_GOOGLE_ID/);
  });

  it('allows Google OAuth without a client id in development', () => {
    const env = parseEnv({
      ...base,
      PAYMENT_PROVIDERS: '',
      OTP_CHANNELS: '',
      FEATURE_OAUTH_GOOGLE: 'true',
    });
    expect(env.FEATURE_OAUTH_GOOGLE).toBe('true');
    expect(env.AUTH_GOOGLE_ID).toBeUndefined();
  });

  it('rejects unknown payment providers', () => {
    expect(() =>
      parseEnv({
        ...base,
        NODE_ENV: 'test',
        PAYMENT_PROVIDERS: 'paypal',
        OTP_CHANNELS: '',
      }),
    ).toThrow(/Unknown payment provider/);
  });
});
