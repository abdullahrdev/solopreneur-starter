export const SESSION_COOKIE = 'starter_session';
export const REFRESH_COOKIE = 'starter_refresh';
export const GUEST_SESSION_COOKIE = 'starter_guest_session';

/** Access token cookie max-age (15 minutes). */
export const ACCESS_COOKIE_MAX_AGE = 60 * 15;

/** Refresh token cookie max-age (7 days). */
export const REFRESH_COOKIE_MAX_AGE = 60 * 60 * 24 * 7;

export function getSessionCookieOptions(maxAgeSeconds = ACCESS_COOKIE_MAX_AGE) {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: maxAgeSeconds,
  };
}

export function getRefreshCookieOptions(
  maxAgeSeconds = REFRESH_COOKIE_MAX_AGE,
) {
  return getSessionCookieOptions(maxAgeSeconds);
}
