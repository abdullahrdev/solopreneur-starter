import { z } from 'zod';
import { parseUsdToPkrRate } from '@starter/shared';

const boolish = z.string().optional();

function googleOAuthEnabled(value: string | undefined) {
  if (!value?.trim()) return false;
  return !['0', 'false', 'off', 'no'].includes(value.trim().toLowerCase());
}

export const envSchema = z
  .object({
    NODE_ENV: z
      .enum(['development', 'production', 'test'])
      .default('development'),
    PORT: z.coerce.number().default(3001),
    DATABASE_URL: z.string().min(1),
    FRONTEND_URL: z.string().url().default('http://localhost:3000'),
    JWT_SECRET: z.string().min(16).default('dev-only-change-me-jwt-secret'),
    JWT_ACCESS_TTL: z.string().default('15m'),
    JWT_REFRESH_TTL_SECONDS: z.coerce.number().int().positive().default(604800),
    OTP_TTL_SECONDS: z.coerce.number().int().positive().default(300),
    PAYMENT_PROVIDERS: z.string().default('stripe'),
    OTP_CHANNELS: z.string().default('email'),
    /** Fallback PKR rupees per 1 USD when Frankfurter has no fresh rate. */
    USD_TO_PKR_RATE: z.string().optional(),

    FEATURE_RBAC_ADMIN: boolish,
    FEATURE_OAUTH_GOOGLE: boolish,
    FEATURE_OAUTH_APPLE: boolish,
    FEATURE_CART: boolish,
    FEATURE_ADMIN_DASHBOARD: boolish,

    STRIPE_SECRET_KEY: z.string().optional(),
    STRIPE_WEBHOOK_SECRET: z.string().optional(),
    STRIPE_PUBLISHABLE_KEY: z.string().optional(),

    JAZZCASH_MERCHANT_ID: z.string().optional(),
    JAZZCASH_PASSWORD: z.string().optional(),
    JAZZCASH_INTEGRITY_SALT: z.string().optional(),
    JAZZCASH_RETURN_URL: z.string().optional(),
    JAZZCASH_POST_URL: z.string().optional(),

    EASYPAISA_STORE_ID: z.string().optional(),
    EASYPAISA_HASH_KEY: z.string().optional(),
    EASYPAISA_RETURN_URL: z.string().optional(),
    EASYPAISA_POST_URL: z.string().optional(),

    TWILIO_ACCOUNT_SID: z.string().optional(),
    TWILIO_AUTH_TOKEN: z.string().optional(),
    TWILIO_WHATSAPP_FROM: z.string().optional(),

    RESEND_API_KEY: z.string().optional(),
    EMAIL_FROM: z.string().optional(),

    AUTH_SECRET: z.string().optional(),
    AUTH_GOOGLE_ID: z.string().optional(),
    AUTH_GOOGLE_SECRET: z.string().optional(),
    AUTH_APPLE_ID: z.string().optional(),
    AUTH_APPLE_SECRET: z.string().optional(),
  })
  .superRefine((env, ctx) => {
    const payments = env.PAYMENT_PROVIDERS.split(',')
      .map((p) => p.trim().toLowerCase())
      .filter(Boolean);
    const channels = env.OTP_CHANNELS.split(',')
      .map((c) => c.trim().toLowerCase())
      .filter(Boolean);

    // Local/dev/test can boot without provider secrets (channels log or no-op).
    // Production still requires secrets for every enabled provider/channel.
    const requireSecrets = env.NODE_ENV === 'production';

    const requireWhen = (
      enabled: boolean,
      key: keyof typeof env,
      message: string,
    ) => {
      if (requireSecrets && enabled && !env[key]) {
        ctx.addIssue({
          code: 'custom',
          path: [key],
          message,
        });
      }
    };

    if (payments.includes('stripe')) {
      requireWhen(true, 'STRIPE_SECRET_KEY', 'Required when stripe is enabled');
      requireWhen(
        true,
        'STRIPE_WEBHOOK_SECRET',
        'Required when stripe is enabled',
      );
    }
    if (payments.includes('jazzcash')) {
      requireWhen(
        true,
        'JAZZCASH_MERCHANT_ID',
        'Required when jazzcash is enabled',
      );
      requireWhen(
        true,
        'JAZZCASH_PASSWORD',
        'Required when jazzcash is enabled',
      );
      requireWhen(
        true,
        'JAZZCASH_INTEGRITY_SALT',
        'Required when jazzcash is enabled',
      );
      requireWhen(
        true,
        'JAZZCASH_RETURN_URL',
        'Required when jazzcash is enabled',
      );
    }
    if (payments.includes('easypaisa')) {
      requireWhen(
        true,
        'EASYPAISA_STORE_ID',
        'Required when easypaisa is enabled',
      );
      requireWhen(
        true,
        'EASYPAISA_HASH_KEY',
        'Required when easypaisa is enabled',
      );
      requireWhen(
        true,
        'EASYPAISA_RETURN_URL',
        'Required when easypaisa is enabled',
      );
      requireWhen(
        true,
        'EASYPAISA_POST_URL',
        'Required when easypaisa is enabled',
      );
    }
    if (channels.includes('whatsapp')) {
      requireWhen(
        true,
        'TWILIO_ACCOUNT_SID',
        'Required when whatsapp OTP is enabled',
      );
      requireWhen(
        true,
        'TWILIO_AUTH_TOKEN',
        'Required when whatsapp OTP is enabled',
      );
      requireWhen(
        true,
        'TWILIO_WHATSAPP_FROM',
        'Required when whatsapp OTP is enabled',
      );
    }
    if (channels.includes('email') && env.NODE_ENV === 'production') {
      requireWhen(true, 'RESEND_API_KEY', 'Required when email OTP is enabled');
      requireWhen(true, 'EMAIL_FROM', 'Required when email OTP is enabled');
    }
    if (
      requireSecrets &&
      googleOAuthEnabled(env.FEATURE_OAUTH_GOOGLE) &&
      !env.AUTH_GOOGLE_ID?.trim()
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['AUTH_GOOGLE_ID'],
        message: 'Required when Google OAuth is enabled',
      });
    }

    const rateInput = env.USD_TO_PKR_RATE?.trim() ?? '';
    const usdToPkrRate = rateInput ? parseUsdToPkrRate(rateInput) : null;
    const walletEnabled =
      payments.includes('jazzcash') || payments.includes('easypaisa');
    if (rateInput && usdToPkrRate === null) {
      ctx.addIssue({
        code: 'custom',
        path: ['USD_TO_PKR_RATE'],
        message: 'USD_TO_PKR_RATE must be a positive number',
      });
    } else if (requireSecrets && walletEnabled && usdToPkrRate === null) {
      ctx.addIssue({
        code: 'custom',
        path: ['USD_TO_PKR_RATE'],
        message:
          'USD_TO_PKR_RATE is required when a Pakistan wallet is enabled',
      });
    }

    for (const payment of payments) {
      if (!['stripe', 'jazzcash', 'easypaisa'].includes(payment)) {
        ctx.addIssue({
          code: 'custom',
          path: ['PAYMENT_PROVIDERS'],
          message: `Unknown payment provider: ${payment}`,
        });
      }
    }
    for (const channel of channels) {
      if (!['email', 'whatsapp'].includes(channel)) {
        ctx.addIssue({
          code: 'custom',
          path: ['OTP_CHANNELS'],
          message: `Unknown OTP channel: ${channel}`,
        });
      }
    }
  });

export type Env = z.infer<typeof envSchema>;

export function parseEnv(input: Record<string, unknown>) {
  return envSchema.parse(input);
}
