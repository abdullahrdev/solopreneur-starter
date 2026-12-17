import { getToken } from 'next-auth/jwt';
import { NextResponse } from 'next/server';
import type {
  OAuthExchangePayload,
  PasswordLoginResponse,
} from '@starter/shared';
import { getApiUrl } from '@/lib/features';
import {
  ACCESS_COOKIE_MAX_AGE,
  getRefreshCookieOptions,
  getSessionCookieOptions,
  REFRESH_COOKIE,
  REFRESH_COOKIE_MAX_AGE,
  SESSION_COOKIE,
} from '@/lib/session';

function requestIsSecure(request: Request) {
  const forwarded = request.headers
    .get('x-forwarded-proto')
    ?.split(',')[0]
    ?.trim();
  if (forwarded) return forwarded === 'https';
  return new URL(request.url).protocol === 'https:';
}

type ProviderToken = {
  oauthProvider?: string;
  oauthAccountId?: string;
  oauthEmail?: string | null;
  oauthName?: string | null;
  idToken?: string;
};

/**
 * Exchange the Auth.js cookie for a Nest session.
 * Identity is taken from that cookie, never from the request body.
 */
export async function POST(request: Request) {
  await request.json().catch(() => undefined);

  const secret = process.env.AUTH_SECRET ?? process.env.JWT_SECRET;
  let token: ProviderToken | null = null;
  if (secret) {
    token = (await getToken({
      req: request,
      secret,
      secureCookie: requestIsSecure(request),
    })) as ProviderToken | null;
  }
  if (!token?.oauthProvider) {
    return NextResponse.json(
      { message: 'Sign-in session expired. Try again.' },
      { status: 401 },
    );
  }

  let body: OAuthExchangePayload;
  if (token.oauthProvider === 'google') {
    if (!token.idToken) {
      return NextResponse.json(
        { message: 'Google sign-in session expired. Try again.' },
        { status: 401 },
      );
    }
    body = { provider: 'google', idToken: token.idToken };
  } else if (token.oauthProvider === 'apple') {
    if (!token.oauthAccountId) {
      return NextResponse.json(
        { message: 'Apple sign-in session expired. Try again.' },
        { status: 401 },
      );
    }
    body = {
      provider: 'apple',
      providerAccountId: token.oauthAccountId,
      email: token.oauthEmail ?? null,
      name: token.oauthName ?? null,
    };
  } else {
    return NextResponse.json(
      { message: 'Unsupported sign-in provider' },
      { status: 400 },
    );
  }

  const userAgent = request.headers.get('user-agent');
  const res = await fetch(`${getApiUrl()}/auth/oauth/exchange`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(userAgent ? { 'User-Agent': userAgent } : {}),
    },
    body: JSON.stringify(body),
  });
  const data = (await res.json()) as PasswordLoginResponse & {
    message?: string | string[];
  };
  if (!res.ok) {
    return NextResponse.json(
      { message: data.message ?? 'OAuth exchange failed' },
      { status: res.status },
    );
  }

  if ('mfaRequired' in data && data.mfaRequired) {
    return NextResponse.json({
      mfaRequired: true,
      mfaToken: data.mfaToken,
      challengeId: data.challengeId,
      channel: data.channel,
    });
  }

  if (!('accessToken' in data) || !data.accessToken || !data.refreshToken) {
    return NextResponse.json(
      { message: 'OAuth exchange failed' },
      { status: 502 },
    );
  }

  const response = NextResponse.json({ ok: true, user: data.user });
  response.cookies.set(
    SESSION_COOKIE,
    data.accessToken,
    getSessionCookieOptions(ACCESS_COOKIE_MAX_AGE),
  );
  response.cookies.set(
    REFRESH_COOKIE,
    data.refreshToken,
    getRefreshCookieOptions(REFRESH_COOKIE_MAX_AGE),
  );
  return response;
}
