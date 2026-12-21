import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  createRemoteJWKSet,
  jwtVerify,
  type JWTPayload,
  type JWTVerifyGetKey,
} from 'jose';
import type { Env } from '../config/env.schema';

const GOOGLE_ISSUERS = [
  'https://accounts.google.com',
  'accounts.google.com',
] as const;

const googleJwks = createRemoteJWKSet(
  new URL('https://www.googleapis.com/oauth2/v3/certs'),
);

export type GoogleIdentity = {
  sub: string;
  email: string;
  name: string | null;
};

export async function verifyGoogleIdToken(
  idToken: string,
  audience: string,
  key: JWTVerifyGetKey | CryptoKey,
): Promise<GoogleIdentity> {
  const trimmedAudience = audience.trim();
  if (!idToken.trim() || !trimmedAudience) {
    throw new UnauthorizedException('Invalid Google token');
  }

  let payload: JWTPayload;
  try {
    const verified = await jwtVerify(idToken, key, {
      issuer: [...GOOGLE_ISSUERS],
      audience: trimmedAudience,
    });
    payload = verified.payload;
  } catch {
    throw new UnauthorizedException('Invalid Google token');
  }

  const sub = typeof payload.sub === 'string' ? payload.sub.trim() : '';
  if (!sub) {
    throw new UnauthorizedException('Invalid Google token');
  }
  if (payload.email_verified !== true) {
    throw new UnauthorizedException('Google email is not verified');
  }

  const email =
    typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '';
  if (!email.includes('@')) {
    throw new UnauthorizedException('Google account has no email');
  }

  const name =
    typeof payload.name === 'string' && payload.name.trim()
      ? payload.name.trim()
      : null;
  return { sub, email, name };
}

@Injectable()
export class GoogleIdTokenVerifier {
  constructor(private readonly config: ConfigService<Env, true>) {}

  verify(idToken: string): Promise<GoogleIdentity> {
    const audience = this.config.get('AUTH_GOOGLE_ID', { infer: true }) ?? '';
    return verifyGoogleIdToken(idToken, audience, googleJwks);
  }
}
