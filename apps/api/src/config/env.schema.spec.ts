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
