import type { PaymentProviderId } from './billing';

export type OtpChannelId = 'email' | 'whatsapp';
export type OtpPurpose =
  | 'signup'
  | 'signin'
  | 'forgot_password'
  | 'mfa'
  | 'password_change'
  | 'email_change'
  | 'phone_change'
  | 'phone_reauth';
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
  mfaToken?: string;
  /** When purpose is signup, optionally set the account password after email/phone verification. */
  password?: string;
}

export interface EmailChangeRequestPayload {
  email: string;
}

export interface EmailChangeVerifyPayload {
  challengeId: string;
  code: string;
}

export interface PhoneChangeRequestPayload {
  phone: string;
  reauthToken?: string;
}

export interface PhoneChangeVerifyPayload {
  challengeId: string;
  code: string;
  reauthToken?: string;
}

export type PhoneReauthMethod = 'password' | 'google' | 'email_otp';

export interface PhoneReauthIdentifyPayload {
  email: string;
}

export interface PhoneReauthIdentifyResponse {
  method: PhoneReauthMethod;
}

export interface PhoneReauthPasswordPayload {
  password: string;
}

export interface PhoneReauthGooglePayload {
  idToken: string;
}

export interface PhoneReauthOtpVerifyPayload {
  challengeId: string;
  code: string;
}

export interface PhoneReauthMfaPayload {
  challengeId: string;
  code: string;
  mfaToken: string;
}

export interface PhoneChangeReauthTokenResponse {
  phoneChangeReauthToken: string;
  tokenType: 'Bearer';
  expiresAt: string;
}

export type PhoneReauthResponse =
  | PhoneChangeReauthTokenResponse
  | PasswordLoginMfaResponse;

export interface AuthUser {
  id: string;
  email: string | null;
  phone: string | null;
  name: string | null;
  role: UserRole;
  hasPassword: boolean;
  twoFactorEnabled: boolean;
  hasGoogle: boolean;
}

export interface AuthTokenResponse {
  accessToken: string;
  refreshToken: string;
  tokenType: 'Bearer';
  user: AuthUser;
  resetToken?: string;
}

export interface RefreshTokenPayload {
  refreshToken: string;
}

export interface UserSession {
  id: string;
  createdAt: string;
  lastUsedAt: string;
  userAgent: string | null;
  current: boolean;
}

export interface UserSessionListResponse {
  sessions: UserSession[];
}

export interface PasswordLoginPayload {
  destination: string;
  password: string;
}

export interface PasswordLoginMfaResponse {
  mfaRequired: true;
  mfaToken: string;
  challengeId: string;
  channel: OtpChannelId;
}

export type PasswordLoginResponse =
  | AuthTokenResponse
  | PasswordLoginMfaResponse;

export interface PasswordSetPayload {
  password: string;
}

export interface PasswordChangePayload {
  currentPassword: string;
  newPassword: string;
}

export interface PasswordChangeWithOtpPayload {
  passwordChangeToken: string;
  password: string;
}

export interface PasswordChangeTokenResponse {
  passwordChangeToken: string;
  tokenType: 'Bearer';
}

export interface TwoFactorUpdatePayload {
  enabled: boolean;
}

export interface OAuthExchangePayload {
  provider: OAuthProviderId;
  /**
   * Google ID token. Required for Google. The API verifies this token and
   * ignores email, name, and providerAccountId for that provider.
   */
  idToken?: string;
  /** Apple scaffold only. Ignored for Google. */
  providerAccountId?: string;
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
  /** PKR rupees per 1 USD from the cached Frankfurter rate or the env fallback. */
  usdToPkrRate: number | null;
}

export const OTP_CHANNEL_IDS: OtpChannelId[] = ['email', 'whatsapp'];
export const OTP_PURPOSES: OtpPurpose[] = [
  'signup',
  'signin',
  'forgot_password',
  'mfa',
  'password_change',
  'email_change',
  'phone_change',
  'phone_reauth',
];
export const OAUTH_PROVIDER_IDS: OAuthProviderId[] = ['google', 'apple'];

export const PASSWORD_MIN_LENGTH = 8;

export const PASSWORD_RULES: string[] = [
  `At least ${PASSWORD_MIN_LENGTH} characters`,
  'At least one uppercase letter',
  'At least one lowercase letter',
  'At least one number',
  'At least one symbol',
];

const HAS_UPPER = /[A-Z]/;
const HAS_LOWER = /[a-z]/;
const HAS_DIGIT = /\d/;
const HAS_SYMBOL = /[^A-Za-z0-9]/;

export function validatePassword(password: string): {
  ok: boolean;
  message?: string;
} {
  if (!password || password.length < PASSWORD_MIN_LENGTH) {
    return {
      ok: false,
      message: `Password must be at least ${PASSWORD_MIN_LENGTH} characters`,
    };
  }
  if (!HAS_UPPER.test(password)) {
    return {
      ok: false,
      message: 'Password must include an uppercase letter',
    };
  }
  if (!HAS_LOWER.test(password)) {
    return {
      ok: false,
      message: 'Password must include a lowercase letter',
    };
  }
  if (!HAS_DIGIT.test(password)) {
    return {
      ok: false,
      message: 'Password must include a number',
    };
  }
  if (!HAS_SYMBOL.test(password)) {
    return {
      ok: false,
      message: 'Password must include a symbol',
    };
  }
  return { ok: true };
}
