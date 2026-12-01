'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';

/**
 * After Auth.js provider login, exchange profile for app JWT.
 * Requires SessionProvider + token fields; thin scaffold uses session user id/email.
 */
export default function OAuthCallbackPage() {
  const router = useRouter();
  const { data, status } = useSession();
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (status !== 'authenticated' || !data?.user) return;

    const run = async () => {
      try {
        const provider =
          (data as { provider?: string }).provider === 'apple'
            ? 'apple'
            : 'google';
        const providerAccountId =
          (data as { providerAccountId?: string }).providerAccountId ??
          data.user?.email ??
          data.user?.name ??
          'unknown';

        const res = await fetch('/api/auth/oauth-complete', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            provider,
            providerAccountId,
            email: data.user?.email,
            name: data.user?.name,
          }),
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.message ?? 'OAuth exchange failed');
        router.replace('/');
        router.refresh();
      } catch (e) {
        setError(e instanceof Error ? e.message : 'OAuth exchange failed');
      }
    };

    void run();
  }, [data, router, status]);

  return (
    <main className="flex min-h-screen items-center justify-center p-6">
      <p className="text-sm text-muted-foreground">
        {error ?? 'Completing sign-in…'}
      </p>
    </main>
  );
}
