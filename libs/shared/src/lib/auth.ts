import type { PaymentProviderId } from './billing';

export type OtpChannelId = 'email' | 'whatsapp';

export interface OtpRequestPayload {
  channel: OtpChannelId;
  destination: string;
}

export interface OtpRequestResponse {
  challengeId: string;
  channel: OtpChannelId;
  expiresAt: string;
}

export interface OtpVerifyPayload {
  challengeId: string;
  code: string;
}

export interface AuthTokenResponse {
  accessToken: string;
  tokenType: 'Bearer';
  user: {
    id: string;
    email: string | null;
    phone: string | null;
    name: string | null;
  };
}

export interface FeaturesResponse {
  paymentProviders: PaymentProviderId[];
  otpChannels: OtpChannelId[];
}

export const OTP_CHANNEL_IDS: OtpChannelId[] = ['email', 'whatsapp'];
