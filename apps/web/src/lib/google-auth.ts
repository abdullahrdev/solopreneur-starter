import { getClientFeatureFlags } from '@/lib/features';

/** True only when Auth.js will actually register the Google provider. */
export function isGoogleAuthConfigured(): boolean {
  const clientId = process.env.AUTH_GOOGLE_ID?.trim();
  const clientSecret = process.env.AUTH_GOOGLE_SECRET?.trim();
  return Boolean(
    getClientFeatureFlags().oauthGoogle && clientId && clientSecret,
  );
}
