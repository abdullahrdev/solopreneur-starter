import { cookies } from 'next/headers';
import { getClientFeatureFlags, getApiUrl } from '@/lib/features';
import { SESSION_COOKIE } from '@/lib/session';
import { SiteNav } from '@/components/site-nav';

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
    <header className="flex w-full items-center justify-between border-b px-4 py-3 md:px-6">
      <SiteNav
        signedIn={signedIn}
        role={role}
        showCart={flags.cart}
        showAdmin={flags.adminDashboard}
      />
    </header>
  );
}
