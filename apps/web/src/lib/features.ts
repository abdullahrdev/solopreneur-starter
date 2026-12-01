import type {
  FeatureFlags,
  OtpChannelId,
  PaymentProviderId,
} from '@starter/shared';
import { OTP_CHANNEL_IDS, PAYMENT_PROVIDER_IDS } from '@starter/shared';

function parseCsvFlags<T extends string>(
  value: string | undefined,
  allowed: readonly T[],
): T[] {
  if (!value?.trim()) return [];
  return value
    .split(',')
    .map((part) => part.trim().toLowerCase())
    .filter((part): part is T => (allowed as readonly string[]).includes(part));
}

function flagEnabled(value: string | undefined, fallback: boolean) {
  if (value === undefined || value === '') return fallback;
  return !['0', 'false', 'off', 'no'].includes(value.toLowerCase());
}

export function getClientPaymentProviders(): PaymentProviderId[] {
  return parseCsvFlags(
    process.env.NEXT_PUBLIC_PAYMENT_PROVIDERS,
    PAYMENT_PROVIDER_IDS,
  );
}

export function getClientOtpChannels(): OtpChannelId[] {
  return parseCsvFlags(process.env.NEXT_PUBLIC_OTP_CHANNELS, OTP_CHANNEL_IDS);
}

export function getClientFeatureFlags(): FeatureFlags {
  return {
    rbacAdmin: flagEnabled(process.env.NEXT_PUBLIC_FEATURE_RBAC_ADMIN, true),
    oauthGoogle: flagEnabled(
      process.env.NEXT_PUBLIC_FEATURE_OAUTH_GOOGLE,
      false,
    ),
    oauthApple: flagEnabled(process.env.NEXT_PUBLIC_FEATURE_OAUTH_APPLE, false),
    cart: flagEnabled(process.env.NEXT_PUBLIC_FEATURE_CART, true),
    adminDashboard: flagEnabled(
      process.env.NEXT_PUBLIC_FEATURE_ADMIN_DASHBOARD,
      true,
    ),
  };
}

export function getApiUrl(): string {
  return process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001';
}
