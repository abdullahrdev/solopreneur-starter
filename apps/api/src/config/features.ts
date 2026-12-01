import type {
  FeatureFlags,
  OtpChannelId,
  PaymentProviderId,
} from '@starter/shared';
import { OTP_CHANNEL_IDS, PAYMENT_PROVIDER_IDS } from '@starter/shared';
import type { Env } from './env.schema';

export function parseCsvFlags<T extends string>(
  value: string | undefined,
  allowed: readonly T[],
): T[] {
  if (!value?.trim()) return [];
  return value
    .split(',')
    .map((part) => part.trim().toLowerCase())
    .filter((part): part is T => (allowed as readonly string[]).includes(part));
}

export function enabledPayments(
  paymentProviders: string | undefined,
): PaymentProviderId[] {
  return parseCsvFlags(paymentProviders, PAYMENT_PROVIDER_IDS);
}

export function enabledOtpChannels(
  otpChannels: string | undefined,
): OtpChannelId[] {
  return parseCsvFlags(otpChannels, OTP_CHANNEL_IDS);
}

function flagEnabled(value: string | boolean | undefined, fallback = true) {
  if (value === undefined || value === '') return fallback;
  if (typeof value === 'boolean') return value;
  return !['0', 'false', 'off', 'no'].includes(value.toLowerCase());
}

export function resolveFeatureFlags(env: {
  FEATURE_RBAC_ADMIN?: string;
  FEATURE_OAUTH_GOOGLE?: string;
  FEATURE_OAUTH_APPLE?: string;
  FEATURE_CART?: string;
  FEATURE_ADMIN_DASHBOARD?: string;
}): FeatureFlags {
  return {
    rbacAdmin: flagEnabled(env.FEATURE_RBAC_ADMIN, true),
    oauthGoogle: flagEnabled(env.FEATURE_OAUTH_GOOGLE, false),
    oauthApple: flagEnabled(env.FEATURE_OAUTH_APPLE, false),
    cart: flagEnabled(env.FEATURE_CART, true),
    adminDashboard: flagEnabled(env.FEATURE_ADMIN_DASHBOARD, true),
  };
}

export function featureFlagsFromConfig(env: Env): FeatureFlags {
  return resolveFeatureFlags(env);
}
