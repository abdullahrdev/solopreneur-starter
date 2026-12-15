import { cookies } from 'next/headers';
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

function clearSessionCookies(response: NextResponse) {
  response.cookies.set(SESSION_COOKIE, '', {
    ...getSessionCookieOptions(0),
    maxAge: 0,
  });
  response.cookies.set(REFRESH_COOKIE, '', {
    ...getRefreshCookieOptions(0),
    maxAge: 0,
  });
}

function setSessionCookies(
  response: NextResponse,
  accessToken: string,
  refreshToken: string,
) {
  response.cookies.set(
    SESSION_COOKIE,
    accessToken,
    getSessionCookieOptions(ACCESS_COOKIE_MAX_AGE),
  );
  response.cookies.set(
    REFRESH_COOKIE,
    refreshToken,
    getRefreshCookieOptions(REFRESH_COOKIE_MAX_AGE),
  );
}

async function fetchMe(accessToken: string) {
  const res = await fetch(`${getApiUrl()}/auth/me`, {
    headers: { Authorization: `Bearer ${accessToken}` },
    cache: 'no-store',
  });
  if (!res.ok) {
    return null;
  }
  return res.json();
}

async function refreshPair(refreshToken: string, userAgent: string | null) {
  const res = await fetch(`${getApiUrl()}/auth/refresh`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(userAgent ? { 'User-Agent': userAgent } : {}),
    },
    body: JSON.stringify({ refreshToken }),
    cache: 'no-store',
  });
  if (!res.ok) {
    return null;
  }
  return res.json() as Promise<{
    accessToken: string;
    refreshToken: string;
    user: unknown;
  }>;
}

export async function GET(request: Request) {
  const jar = await cookies();
  const accessToken = jar.get(SESSION_COOKIE)?.value;
  const refreshToken = jar.get(REFRESH_COOKIE)?.value;

  if (accessToken) {
    const user = await fetchMe(accessToken);
    if (user) {
      return NextResponse.json({ user, accessToken });
    }
  }

  if (refreshToken) {
    const pair = await refreshPair(
      refreshToken,
      request.headers.get('user-agent'),
    );
    if (pair?.accessToken && pair.refreshToken) {
      const user = pair.user ?? (await fetchMe(pair.accessToken));
      if (user) {
        const response = NextResponse.json({
          user,
          accessToken: pair.accessToken,
        });
        setSessionCookies(response, pair.accessToken, pair.refreshToken);
        return response;
      }
    }
  }

  const response = NextResponse.json({ user: null });
  if (accessToken || refreshToken) {
    clearSessionCookies(response);
  }
  return response;
}

export async function POST(request: Request) {
  const body = (await request.json()) as {
    accessToken?: string;
    refreshToken?: string;
  };
  if (!body.accessToken || !body.refreshToken) {
    return NextResponse.json(
      { message: 'accessToken and refreshToken required' },
      { status: 400 },
    );
  }
  const response = NextResponse.json({ ok: true });
  setSessionCookies(response, body.accessToken, body.refreshToken);
  return response;
}

export async function DELETE() {
  const jar = await cookies();
  const refreshToken = jar.get(REFRESH_COOKIE)?.value;

  if (refreshToken) {
    await fetch(`${getApiUrl()}/auth/logout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken }),
    }).catch(() => undefined);
  }

  const response = NextResponse.json({ ok: true });
  clearSessionCookies(response);
  return response;
}
