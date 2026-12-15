import { NextResponse, type NextRequest } from 'next/server';
import {
  ACCESS_COOKIE_MAX_AGE,
  getRefreshCookieOptions,
  getSessionCookieOptions,
  REFRESH_COOKIE,
  REFRESH_COOKIE_MAX_AGE,
  SESSION_COOKIE,
} from '@/lib/session';

function getApiUrl() {
  return process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001';
}

function isJwtExpired(token: string): boolean {
  try {
    const payloadPart = token.split('.')[1];
    if (!payloadPart) return true;
    const padded = payloadPart.replace(/-/g, '+').replace(/_/g, '/');
    const json = atob(padded);
    const payload = JSON.parse(json) as { exp?: number };
    if (!payload.exp) return true;
    // Refresh a little early to avoid edge races
    return payload.exp * 1000 <= Date.now() + 30_000;
  } catch {
    return true;
  }
}

function clearAuthCookies(response: NextResponse) {
  response.cookies.set(SESSION_COOKIE, '', {
    ...getSessionCookieOptions(0),
    maxAge: 0,
  });
  response.cookies.set(REFRESH_COOKIE, '', {
    ...getRefreshCookieOptions(0),
    maxAge: 0,
  });
}

export async function middleware(request: NextRequest) {
  const accessToken = request.cookies.get(SESSION_COOKIE)?.value;
  const refreshToken = request.cookies.get(REFRESH_COOKIE)?.value;

  if (!refreshToken) {
    return NextResponse.next();
  }

  const needsRefresh = !accessToken || isJwtExpired(accessToken);
  if (!needsRefresh) {
    return NextResponse.next();
  }

  try {
    const userAgent = request.headers.get('user-agent');
    const res = await fetch(`${getApiUrl()}/auth/refresh`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(userAgent ? { 'User-Agent': userAgent } : {}),
      },
      body: JSON.stringify({ refreshToken }),
      cache: 'no-store',
    });

    const response = NextResponse.next();

    if (!res.ok) {
      clearAuthCookies(response);
      return response;
    }

    const data = (await res.json()) as {
      accessToken?: string;
      refreshToken?: string;
    };

    if (!data.accessToken || !data.refreshToken) {
      clearAuthCookies(response);
      return response;
    }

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
  } catch {
    return NextResponse.next();
  }
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|api/session|api/auth).*)',
  ],
};
