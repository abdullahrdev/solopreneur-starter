#!/usr/bin/env tsx
/**
 * Interactive (or non-interactive) setup for payment providers and OTP channels.
 *
 * Usage:
 *   pnpm configure
 *   pnpm configure -- --payments=stripe,jazzcash --otp=email,whatsapp --non-interactive
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import * as p from '@clack/prompts';

const ROOT = path.resolve(__dirname, '..');
const ENV_PATH = path.join(ROOT, '.env');
const ENV_EXAMPLE_PATH = path.join(ROOT, '.env.example');

type PaymentProvider = 'stripe' | 'jazzcash' | 'easypaisa';
type OtpChannel = 'email' | 'whatsapp';

const ALL_PAYMENTS: PaymentProvider[] = ['stripe', 'jazzcash', 'easypaisa'];
const ALL_OTP: OtpChannel[] = ['email', 'whatsapp'];

function parseArgs(argv: string[]) {
  const flags = new Map<string, string | boolean>();
  for (const arg of argv) {
    if (arg === '--' || !arg.startsWith('--')) continue;
    const [key, value] = arg.slice(2).split('=');
    if (!key) continue;
    flags.set(key, value ?? true);
  }
  return flags;
}

function parseList<T extends string>(
  value: string | undefined,
  allowed: readonly T[],
): T[] {
  if (!value?.trim()) return [];
  return value
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter((s): s is T => (allowed as readonly string[]).includes(s));
}

function readEnvFile(filePath: string): Record<string, string> {
  if (!fs.existsSync(filePath)) return {};
  const result: Record<string, string> = {};
  for (const line of fs.readFileSync(filePath, 'utf8').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    result[trimmed.slice(0, eq)] = trimmed.slice(eq + 1);
  }
  return result;
}

function formatEnv(values: Record<string, string>): string {
  const sections: Array<{ title: string; keys: string[] }> = [
    {
      title: 'API',
      keys: [
        'DATABASE_URL',
        'PORT',
        'NODE_ENV',
        'FRONTEND_URL',
        'JWT_SECRET',
        'OTP_TTL_SECONDS',
        'PAYMENT_PROVIDERS',
        'OTP_CHANNELS',
        'FEATURE_RBAC_ADMIN',
        'FEATURE_OAUTH_GOOGLE',
        'FEATURE_OAUTH_APPLE',
        'FEATURE_CART',
        'FEATURE_ADMIN_DASHBOARD',
      ],
    },
    {
      title: 'Web',
      keys: [
        'NEXT_PUBLIC_API_URL',
        'NEXT_PUBLIC_PAYMENT_PROVIDERS',
        'NEXT_PUBLIC_OTP_CHANNELS',
        'NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY',
        'NEXT_PUBLIC_FEATURE_RBAC_ADMIN',
        'NEXT_PUBLIC_FEATURE_OAUTH_GOOGLE',
        'NEXT_PUBLIC_FEATURE_OAUTH_APPLE',
        'NEXT_PUBLIC_FEATURE_CART',
        'NEXT_PUBLIC_FEATURE_ADMIN_DASHBOARD',
        'AUTH_SECRET',
        'AUTH_GOOGLE_ID',
        'AUTH_GOOGLE_SECRET',
        'AUTH_APPLE_ID',
        'AUTH_APPLE_SECRET',
      ],
    },
    {
      title: 'Stripe',
      keys: [
        'STRIPE_SECRET_KEY',
        'STRIPE_WEBHOOK_SECRET',
        'STRIPE_PUBLISHABLE_KEY',
      ],
    },
    {
      title:
        'Fallback PKR per 1 USD when Frankfurter has no fresh USD/PKR rate. Required in production when a PK wallet is enabled',
      keys: ['USD_TO_PKR_RATE'],
    },
    {
      title: 'JazzCash',
      keys: [
        'JAZZCASH_MERCHANT_ID',
        'JAZZCASH_PASSWORD',
        'JAZZCASH_INTEGRITY_SALT',
        'JAZZCASH_RETURN_URL',
        'JAZZCASH_POST_URL',
      ],
    },
    {
      title: 'EasyPaisa',
      keys: [
        'EASYPAISA_STORE_ID',
        'EASYPAISA_HASH_KEY',
        'EASYPAISA_RETURN_URL',
        'EASYPAISA_POST_URL',
      ],
    },
    {
      title: 'Twilio WhatsApp',
      keys: [
        'TWILIO_ACCOUNT_SID',
        'TWILIO_AUTH_TOKEN',
        'TWILIO_WHATSAPP_FROM',
      ],
    },
    {
      title:
        'Email (Resend) — optional in development (OTP logged). Dashboard keys: re_test_ for test mode',
      keys: ['RESEND_API_KEY', 'EMAIL_FROM'],
    },
  ];

  const lines: string[] = [];
  const written = new Set<string>();

  for (const section of sections) {
    const present = section.keys.filter((k) => values[k] !== undefined);
    if (present.length === 0) continue;
    lines.push(`# ${section.title}`);
    for (const key of present) {
      lines.push(`${key}=${values[key]}`);
      written.add(key);
    }
    lines.push('');
  }

  for (const [key, value] of Object.entries(values)) {
    if (written.has(key)) continue;
    lines.push(`${key}=${value}`);
  }

  return `${lines.join('\n').trimEnd()}\n`;
}

async function promptSecret(
  message: string,
  current?: string,
): Promise<string> {
  const value = await p.text({
    message: current ? `${message} (enter to keep)` : message,
    placeholder: current ? '••••••••' : undefined,
    defaultValue: current ?? '',
  });
  if (p.isCancel(value)) {
    p.cancel('Setup cancelled.');
    process.exit(1);
  }
  return value || current || '';
}

async function main() {
  const flags = parseArgs(process.argv.slice(2));
  const nonInteractive = flags.has('non-interactive');

  p.intro('Starter setup — payments & OTP');

  const existing = {
    ...readEnvFile(ENV_EXAMPLE_PATH),
    ...readEnvFile(ENV_PATH),
  };

  let payments: PaymentProvider[];
  let otpChannels: OtpChannel[];

  if (nonInteractive) {
    payments = parseList(String(flags.get('payments') ?? 'stripe'), ALL_PAYMENTS);
    otpChannels = parseList(String(flags.get('otp') ?? 'email'), ALL_OTP);
    if (payments.length === 0) payments = ['stripe'];
    if (otpChannels.length === 0) otpChannels = ['email'];
  } else {
    const paymentSelection = await p.multiselect({
      message: 'Payment providers to enable',
      options: [
        { value: 'stripe', label: 'Stripe (international)' },
        { value: 'jazzcash', label: 'JazzCash (Pakistan)' },
        { value: 'easypaisa', label: 'EasyPaisa (Pakistan)' },
      ],
      initialValues: parseList(
        existing.PAYMENT_PROVIDERS,
        ALL_PAYMENTS,
      ) as PaymentProvider[],
      required: true,
    });
    if (p.isCancel(paymentSelection)) {
      p.cancel('Setup cancelled.');
      process.exit(1);
    }
    payments = paymentSelection as PaymentProvider[];

    const otpSelection = await p.multiselect({
      message: 'OTP channels to enable',
      options: [
        { value: 'email', label: 'Email (Resend)' },
        { value: 'whatsapp', label: 'WhatsApp (Twilio)' },
      ],
      initialValues: parseList(
        existing.OTP_CHANNELS,
        ALL_OTP,
      ) as OtpChannel[],
      required: true,
    });
    if (p.isCancel(otpSelection)) {
      p.cancel('Setup cancelled.');
      process.exit(1);
    }
    otpChannels = otpSelection as OtpChannel[];
  }

  const values: Record<string, string> = { ...existing };

  values.DATABASE_URL =
    values.DATABASE_URL ||
    'postgresql://starter:starter@localhost:5432/starter?schema=public';
  values.PORT = values.PORT || '3001';
  values.NODE_ENV = values.NODE_ENV || 'development';
  values.FRONTEND_URL = values.FRONTEND_URL || 'http://localhost:3000';
  values.NEXT_PUBLIC_API_URL =
    values.NEXT_PUBLIC_API_URL || 'http://localhost:3001';
  values.OTP_TTL_SECONDS = values.OTP_TTL_SECONDS || '300';
  values.JWT_SECRET =
    values.JWT_SECRET || crypto.randomBytes(32).toString('hex');

  values.PAYMENT_PROVIDERS = payments.join(',');
  values.OTP_CHANNELS = otpChannels.join(',');
  values.NEXT_PUBLIC_PAYMENT_PROVIDERS = payments.join(',');
  values.NEXT_PUBLIC_OTP_CHANNELS = otpChannels.join(',');

  values.FEATURE_RBAC_ADMIN = values.FEATURE_RBAC_ADMIN || 'true';
  values.FEATURE_CART = values.FEATURE_CART || 'true';
  values.FEATURE_ADMIN_DASHBOARD = values.FEATURE_ADMIN_DASHBOARD || 'true';
  values.FEATURE_OAUTH_GOOGLE = values.FEATURE_OAUTH_GOOGLE || 'false';
  values.FEATURE_OAUTH_APPLE = values.FEATURE_OAUTH_APPLE || 'false';
  values.NEXT_PUBLIC_FEATURE_RBAC_ADMIN = values.FEATURE_RBAC_ADMIN;
  values.NEXT_PUBLIC_FEATURE_CART = values.FEATURE_CART;
  values.NEXT_PUBLIC_FEATURE_ADMIN_DASHBOARD = values.FEATURE_ADMIN_DASHBOARD;
  values.NEXT_PUBLIC_FEATURE_OAUTH_GOOGLE = values.FEATURE_OAUTH_GOOGLE;
  values.NEXT_PUBLIC_FEATURE_OAUTH_APPLE = values.FEATURE_OAUTH_APPLE;
  values.AUTH_SECRET = values.AUTH_SECRET || values.JWT_SECRET;

  if (!nonInteractive) {
    const flagSelection = await p.multiselect({
      message: 'Feature flags to enable',
      options: [
        { value: 'cart', label: 'Cart / checkout' },
        { value: 'admin', label: 'Admin dashboard' },
        { value: 'google', label: 'Google OAuth' },
        { value: 'apple', label: 'Apple OAuth' },
      ],
      initialValues: [
        values.FEATURE_CART !== 'false' ? 'cart' : '',
        values.FEATURE_ADMIN_DASHBOARD !== 'false' ? 'admin' : '',
        values.FEATURE_OAUTH_GOOGLE === 'true' ? 'google' : '',
        values.FEATURE_OAUTH_APPLE === 'true' ? 'apple' : '',
      ].filter(Boolean),
      required: false,
    });
    if (p.isCancel(flagSelection)) {
      p.cancel('Setup cancelled.');
      process.exit(1);
    }
    const flags = flagSelection as string[];
    values.FEATURE_CART = flags.includes('cart') ? 'true' : 'false';
    values.FEATURE_ADMIN_DASHBOARD = flags.includes('admin') ? 'true' : 'false';
    values.FEATURE_OAUTH_GOOGLE = flags.includes('google') ? 'true' : 'false';
    values.FEATURE_OAUTH_APPLE = flags.includes('apple') ? 'true' : 'false';
    values.FEATURE_RBAC_ADMIN = 'true';
    values.NEXT_PUBLIC_FEATURE_CART = values.FEATURE_CART;
    values.NEXT_PUBLIC_FEATURE_ADMIN_DASHBOARD = values.FEATURE_ADMIN_DASHBOARD;
    values.NEXT_PUBLIC_FEATURE_OAUTH_GOOGLE = values.FEATURE_OAUTH_GOOGLE;
    values.NEXT_PUBLIC_FEATURE_OAUTH_APPLE = values.FEATURE_OAUTH_APPLE;
    values.NEXT_PUBLIC_FEATURE_RBAC_ADMIN = values.FEATURE_RBAC_ADMIN;

    if (flags.includes('google')) {
      p.log.step('Google OAuth');
      values.AUTH_GOOGLE_ID = await promptSecret(
        'AUTH_GOOGLE_ID',
        values.AUTH_GOOGLE_ID,
      );
      values.AUTH_GOOGLE_SECRET = await promptSecret(
        'AUTH_GOOGLE_SECRET',
        values.AUTH_GOOGLE_SECRET,
      );
    }
    if (flags.includes('apple')) {
      p.log.step('Apple OAuth');
      values.AUTH_APPLE_ID = await promptSecret(
        'AUTH_APPLE_ID',
        values.AUTH_APPLE_ID,
      );
      values.AUTH_APPLE_SECRET = await promptSecret(
        'AUTH_APPLE_SECRET',
        values.AUTH_APPLE_SECRET,
      );
    }

    if (payments.includes('stripe')) {
      p.log.step('Stripe credentials');
      values.STRIPE_SECRET_KEY = await promptSecret(
        'STRIPE_SECRET_KEY',
        values.STRIPE_SECRET_KEY,
      );
      values.STRIPE_WEBHOOK_SECRET = await promptSecret(
        'STRIPE_WEBHOOK_SECRET',
        values.STRIPE_WEBHOOK_SECRET,
      );
      values.STRIPE_PUBLISHABLE_KEY = await promptSecret(
        'STRIPE_PUBLISHABLE_KEY',
        values.STRIPE_PUBLISHABLE_KEY,
      );
      values.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY =
        values.STRIPE_PUBLISHABLE_KEY;
    }

    if (payments.includes('jazzcash')) {
      p.log.step('JazzCash credentials');
      values.JAZZCASH_MERCHANT_ID = await promptSecret(
        'JAZZCASH_MERCHANT_ID',
        values.JAZZCASH_MERCHANT_ID,
      );
      values.JAZZCASH_PASSWORD = await promptSecret(
        'JAZZCASH_PASSWORD',
        values.JAZZCASH_PASSWORD,
      );
      values.JAZZCASH_INTEGRITY_SALT = await promptSecret(
        'JAZZCASH_INTEGRITY_SALT',
        values.JAZZCASH_INTEGRITY_SALT,
      );
      values.JAZZCASH_RETURN_URL =
        (await promptSecret(
          'JAZZCASH_RETURN_URL',
          values.JAZZCASH_RETURN_URL ||
            'http://localhost:3001/billing/callbacks/jazzcash',
        )) || 'http://localhost:3001/billing/callbacks/jazzcash';
      values.JAZZCASH_POST_URL =
        values.JAZZCASH_POST_URL ||
        'https://sandbox.jazzcash.com.pk/CustomerPortal/transactionmanagement/merchantform/';
    }

    if (payments.includes('easypaisa')) {
      p.log.step('EasyPaisa credentials');
      values.EASYPAISA_STORE_ID = await promptSecret(
        'EASYPAISA_STORE_ID',
        values.EASYPAISA_STORE_ID,
      );
      values.EASYPAISA_HASH_KEY = await promptSecret(
        'EASYPAISA_HASH_KEY',
        values.EASYPAISA_HASH_KEY,
      );
      values.EASYPAISA_RETURN_URL =
        (await promptSecret(
          'EASYPAISA_RETURN_URL',
          values.EASYPAISA_RETURN_URL ||
            'http://localhost:3001/billing/callbacks/easypaisa',
        )) || 'http://localhost:3001/billing/callbacks/easypaisa';
      values.EASYPAISA_POST_URL = values.EASYPAISA_POST_URL ?? '';
    }

    if (otpChannels.includes('whatsapp')) {
      p.log.step('Twilio WhatsApp credentials');
      values.TWILIO_ACCOUNT_SID = await promptSecret(
        'TWILIO_ACCOUNT_SID',
        values.TWILIO_ACCOUNT_SID,
      );
      values.TWILIO_AUTH_TOKEN = await promptSecret(
        'TWILIO_AUTH_TOKEN',
        values.TWILIO_AUTH_TOKEN,
      );
      values.TWILIO_WHATSAPP_FROM = await promptSecret(
        'TWILIO_WHATSAPP_FROM',
        values.TWILIO_WHATSAPP_FROM || 'whatsapp:+14155238886',
      );
    }

    if (otpChannels.includes('email')) {
      p.log.step('Email (Resend) credentials');
      values.RESEND_API_KEY = await promptSecret(
        'RESEND_API_KEY',
        values.RESEND_API_KEY,
      );
      values.EMAIL_FROM =
        (await promptSecret(
          'EMAIL_FROM',
          values.EMAIL_FROM || 'onboarding@resend.dev',
        )) || 'onboarding@resend.dev';
    }
  } else {
    // Non-interactive: ensure placeholder keys exist for selected providers
    if (payments.includes('stripe')) {
      values.STRIPE_SECRET_KEY = values.STRIPE_SECRET_KEY || 'sk_test_placeholder';
      values.STRIPE_WEBHOOK_SECRET =
        values.STRIPE_WEBHOOK_SECRET || 'whsec_placeholder';
      values.STRIPE_PUBLISHABLE_KEY =
        values.STRIPE_PUBLISHABLE_KEY || 'pk_test_placeholder';
      values.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY =
        values.STRIPE_PUBLISHABLE_KEY;
    }
    if (payments.includes('jazzcash')) {
      values.JAZZCASH_MERCHANT_ID = values.JAZZCASH_MERCHANT_ID || 'placeholder';
      values.JAZZCASH_PASSWORD = values.JAZZCASH_PASSWORD || 'placeholder';
      values.JAZZCASH_INTEGRITY_SALT =
        values.JAZZCASH_INTEGRITY_SALT || 'placeholder';
      values.JAZZCASH_RETURN_URL =
        values.JAZZCASH_RETURN_URL ||
        'http://localhost:3001/billing/callbacks/jazzcash';
      values.JAZZCASH_POST_URL =
        values.JAZZCASH_POST_URL ||
        'https://sandbox.jazzcash.com.pk/CustomerPortal/transactionmanagement/merchantform/';
    }
    if (payments.includes('easypaisa')) {
      values.EASYPAISA_STORE_ID = values.EASYPAISA_STORE_ID || 'placeholder';
      values.EASYPAISA_HASH_KEY = values.EASYPAISA_HASH_KEY || 'placeholder';
      values.EASYPAISA_RETURN_URL =
        values.EASYPAISA_RETURN_URL ||
        'http://localhost:3001/billing/callbacks/easypaisa';
      values.EASYPAISA_POST_URL = values.EASYPAISA_POST_URL ?? '';
    }
    if (otpChannels.includes('whatsapp')) {
      values.TWILIO_ACCOUNT_SID = values.TWILIO_ACCOUNT_SID || 'ACplaceholder';
      values.TWILIO_AUTH_TOKEN = values.TWILIO_AUTH_TOKEN || 'placeholder';
      values.TWILIO_WHATSAPP_FROM =
        values.TWILIO_WHATSAPP_FROM || 'whatsapp:+14155238886';
    }
    if (otpChannels.includes('email')) {
      values.RESEND_API_KEY = values.RESEND_API_KEY || 're_placeholder';
      values.EMAIL_FROM = values.EMAIL_FROM || 'onboarding@resend.dev';
    }
  }

  // Clear unused provider keys from being required later — keep them if present
  if (!payments.includes('stripe')) {
    delete values.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY;
  }

  const envContent = formatEnv(values);
  fs.writeFileSync(ENV_PATH, envContent, 'utf8');

  // Keep .env.example documented with empty/placeholder values
  const exampleValues: Record<string, string> = {
    DATABASE_URL:
      'postgresql://starter:starter@localhost:5432/starter?schema=public',
    PORT: '3001',
    NODE_ENV: 'development',
    FRONTEND_URL: 'http://localhost:3000',
    JWT_SECRET: 'change-me-generate-with-pnpm-configure',
    OTP_TTL_SECONDS: '300',
    PAYMENT_PROVIDERS: 'stripe',
    OTP_CHANNELS: 'email',
    NEXT_PUBLIC_API_URL: 'http://localhost:3001',
    NEXT_PUBLIC_PAYMENT_PROVIDERS: 'stripe',
    NEXT_PUBLIC_OTP_CHANNELS: 'email',
    NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: 'pk_test_...',
    FEATURE_RBAC_ADMIN: 'true',
    FEATURE_OAUTH_GOOGLE: 'false',
    FEATURE_OAUTH_APPLE: 'false',
    FEATURE_CART: 'true',
    FEATURE_ADMIN_DASHBOARD: 'true',
    NEXT_PUBLIC_FEATURE_RBAC_ADMIN: 'true',
    NEXT_PUBLIC_FEATURE_OAUTH_GOOGLE: 'false',
    NEXT_PUBLIC_FEATURE_OAUTH_APPLE: 'false',
    NEXT_PUBLIC_FEATURE_CART: 'true',
    NEXT_PUBLIC_FEATURE_ADMIN_DASHBOARD: 'true',
    AUTH_SECRET: 'change-me',
    AUTH_GOOGLE_ID: '',
    AUTH_GOOGLE_SECRET: '',
    AUTH_APPLE_ID: '',
    AUTH_APPLE_SECRET: '',
    STRIPE_SECRET_KEY: 'sk_test_...',
    STRIPE_WEBHOOK_SECRET: 'whsec_...',
    STRIPE_PUBLISHABLE_KEY: 'pk_test_...',
    USD_TO_PKR_RATE: '280',
    JAZZCASH_MERCHANT_ID: '',
    JAZZCASH_PASSWORD: '',
    JAZZCASH_INTEGRITY_SALT: '',
    JAZZCASH_RETURN_URL: 'http://localhost:3001/billing/callbacks/jazzcash',
    JAZZCASH_POST_URL:
      'https://sandbox.jazzcash.com.pk/CustomerPortal/transactionmanagement/merchantform/',
    EASYPAISA_STORE_ID: '',
    EASYPAISA_HASH_KEY: '',
    EASYPAISA_RETURN_URL: 'http://localhost:3001/billing/callbacks/easypaisa',
    EASYPAISA_POST_URL: '',
    TWILIO_ACCOUNT_SID: '',
    TWILIO_AUTH_TOKEN: '',
    TWILIO_WHATSAPP_FROM: 'whatsapp:+14155238886',
    RESEND_API_KEY: '',
    EMAIL_FROM: 'onboarding@resend.dev',
  };
  fs.writeFileSync(ENV_EXAMPLE_PATH, formatEnv(exampleValues), 'utf8');

  p.outro(
    `Wrote ${path.relative(ROOT, ENV_PATH)}\n` +
      `Payments: ${payments.join(', ')}\n` +
      `OTP: ${otpChannels.join(', ')}\n` +
      `Next: pnpm prisma:generate && pnpm prisma:migrate && pnpm dev`,
  );
}



main().catch((err) => {
  console.error(err);
  process.exit(1);
});
