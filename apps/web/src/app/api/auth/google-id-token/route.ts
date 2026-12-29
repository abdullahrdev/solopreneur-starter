import { getToken } from 'next-auth/jwt';
import { NextResponse } from 'next/server';

function requestIsSecure(request: Request) {
  const forwarded = request.headers
    .get('x-forwarded-proto')
    ?.split(',')[0]
    ?.trim();
  if (forwarded) return forwarded === 'https';
  return new URL(request.url).protocol === 'https';
}

/**
 * Return the Google ID token from the Auth.js cookie.
 * Does not exchange it for a Nest session.
 */
export async function POST(request: Request) {
  const secret = process.env.AUTH_SECRET ?? process.env.JWT_SECRET;
  if (!secret) {
    return NextResponse.json(
      { message: 'Google re-authentication is not configured' },
      { status: 401 },
    );
  }

  const token = (await getToken({
    req: request,
    secret,
    secureCookie: requestIsSecure(request),
  })) as { oauthProvider?: string; idToken?: string } | null;

  if (token?.oauthProvider !== 'google' || !token.idToken) {
    return NextResponse.json(
      { message: 'Google re-authentication was not completed' },
      { status: 401 },
    );
  }

  return NextResponse.json({ idToken: token.idToken });
}
