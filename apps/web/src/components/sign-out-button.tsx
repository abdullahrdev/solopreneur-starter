'use client';

import { useRouter } from 'next/navigation';
import { signOut } from 'next-auth/react';
import { Button } from '@/components/ui/button';
import { getApiUrl } from '@/lib/features';

export function SignOutButton() {
  const router = useRouter();

  async function onSignOut() {
    await fetch(`${getApiUrl()}/auth/logout`, { method: 'POST' }).catch(
      () => undefined,
    );
    await fetch('/api/auth/session', { method: 'DELETE' });
    await signOut({ redirect: false }).catch(() => undefined);
    router.push('/signin');
    router.refresh();
  }

  return (
    <Button variant="outline" size="sm" onClick={onSignOut}>
      Sign out
    </Button>
  );
}
