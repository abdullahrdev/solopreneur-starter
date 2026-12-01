import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { getApiUrl } from '@/lib/features';
import { getSessionCookieOptions, SESSION_COOKIE } from '@/lib/session';

export async function GET() {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (!token) {
    return NextResponse.json({ user: null }, { status: 401 });
  }

  const res = await fetch(`${getApiUrl()}/auth/me`, {
    headers: { Authorization: `Bearer ${token}` },
    cache: 'no-store',
  });
  if (!res.ok) {
    return NextResponse.json({ user: null }, { status: 401 });
  }
  const user = await res.json();
  return NextResponse.json({ user, accessToken: token });
}

export async function POST(request: Request) {
  const body = (await request.json()) as { accessToken?: string };
  if (!body.accessToken) {
    return NextResponse.json(
      { message: 'accessToken required' },
      { status: 400 },
    );
  }
  const response = NextResponse.json({ ok: true });
  response.cookies.set(
    SESSION_COOKIE,
    body.accessToken,
    getSessionCookieOptions(),
  );
  return response;
}

export async function DELETE() {
  const response = NextResponse.json({ ok: true });
  response.cookies.set(SESSION_COOKIE, '', {
    ...getSessionCookieOptions(0),
    maxAge: 0,
  });
  return response;
}
