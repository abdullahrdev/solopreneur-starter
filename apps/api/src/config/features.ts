import type { OtpChannelId, PaymentProviderId } from '@starter/shared';
import { OTP_CHANNEL_IDS, PAYMENT_PROVIDER_IDS } from '@starter/shared';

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
