import { NextResponse } from 'next/server';
import { getApiUrl } from '@/lib/features';
import {
  ACCESS_COOKIE_MAX_AGE,
  getRefreshCookieOptions,
  getSessionCookieOptions,
  REFRESH_COOKIE,
  REFRESH_COOKIE_MAX_AGE,
  SESSION_COOKIE,
} from '@/lib/session';

/** Exchange Auth.js provider profile for app JWT + set httpOnly cookies. */
export async function POST(request: Request) {
  const body = (await request.json()) as {
    provider: 'google' | 'apple';
    providerAccountId: string;
    email?: string | null;
    name?: string | null;
  };

  const userAgent = request.headers.get('user-agent');
  const res = await fetch(`${getApiUrl()}/auth/oauth/exchange`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(userAgent ? { 'User-Agent': userAgent } : {}),
    },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) {
    return NextResponse.json(data, { status: res.status });
  }

  const response = NextResponse.json(data);
  response.cookies.set(
    SESSION_COOKIE,
    data.accessToken,
    getSessionCookieOptions(ACCESS_COOKIE_MAX_AGE),
  );
  if (data.refreshToken) {
    response.cookies.set(
      REFRESH_COOKIE,
      data.refreshToken,
      getRefreshCookieOptions(REFRESH_COOKIE_MAX_AGE),
    );
  }
  return response;
}
