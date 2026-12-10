import Link from 'next/link';
import { cookies } from 'next/headers';
import { getClientFeatureFlags, getApiUrl } from '@/lib/features';
import { SESSION_COOKIE } from '@/lib/session';
import { Button } from '@/components/ui/button';
import { SignOutButton } from '@/components/sign-out-button';

export async function SiteHeader() {
  const flags = getClientFeatureFlags();
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  let role: string | null = null;
  let signedIn = false;

  if (token) {
    try {
      const res = await fetch(`${getApiUrl()}/auth/me`, {
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store',
      });
      if (res.ok) {
        const user = await res.json();
        signedIn = true;
        role = user.role ?? null;
      }
    } catch {
      signedIn = false;
    }
  }

  return (
    <header className="flex w-full items-center justify-between border-b px-6 py-3">
      <nav className="flex items-center gap-4 text-sm">
        <Link href="/" className="font-semibold">
          Starter
        </Link>
        {flags.cart && (
          <Link
            href="/cart"
            className="text-muted-foreground hover:text-foreground"
          >
            Cart
          </Link>
        )}
        {flags.adminDashboard && role === 'ADMIN' && (
          <Link
            href="/admin"
            className="text-muted-foreground hover:text-foreground"
          >
            Admin
          </Link>
        )}
      </nav>
      <div className="flex items-center gap-2">
        {signedIn ? (
          <>
            <Button asChild variant="ghost" size="sm">
              <Link href="/settings">Settings</Link>
            </Button>
            <SignOutButton />
          </>
        ) : (
          <>
            <Button asChild variant="ghost" size="sm">
              <Link href="/signin">Sign in</Link>
            </Button>
            <Button asChild size="sm">
              <Link href="/signup">Sign up</Link>
            </Button>
          </>
        )}
      </div>
    </header>
  );
}
