import type { PaymentProviderId } from './billing';

export type OtpChannelId = 'email' | 'whatsapp';
export type OtpPurpose = 'signup' | 'signin' | 'forgot_password';
export type UserRole = 'USER' | 'ADMIN';
export type OAuthProviderId = 'google' | 'apple';

export interface OtpRequestPayload {
  channel: OtpChannelId;
  destination: string;
  purpose?: OtpPurpose;
}

export interface OtpRequestResponse {
  challengeId: string;
  channel: OtpChannelId;
  purpose: OtpPurpose;
  expiresAt: string;
}

export interface OtpVerifyPayload {
  challengeId: string;
  code: string;
}

export interface AuthUser {
  id: string;
  email: string | null;
  phone: string | null;
  name: string | null;
  role: UserRole;
}

export interface AuthTokenResponse {
  accessToken: string;
  tokenType: 'Bearer';
  user: AuthUser;
  resetToken?: string;
}

export interface OAuthExchangePayload {
  provider: OAuthProviderId;
  providerAccountId: string;
  email?: string | null;
  name?: string | null;
}

export interface PasswordResetPayload {
  resetToken: string;
  password: string;
}

export interface FeatureFlags {
  rbacAdmin: boolean;
  oauthGoogle: boolean;
  oauthApple: boolean;
  cart: boolean;
  adminDashboard: boolean;
}

export interface FeaturesResponse {
  paymentProviders: PaymentProviderId[];
  otpChannels: OtpChannelId[];
  flags: FeatureFlags;
}

export const OTP_CHANNEL_IDS: OtpChannelId[] = ['email', 'whatsapp'];
export const OTP_PURPOSES: OtpPurpose[] = [
  'signup',
  'signin',
  'forgot_password',
];
export const OAUTH_PROVIDER_IDS: OAuthProviderId[] = ['google', 'apple'];
