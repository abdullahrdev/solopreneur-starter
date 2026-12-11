'use client';

import { useRouter } from 'next/navigation';
import { signOut } from 'next-auth/react';
import { Button } from '@/components/ui/button';

export function SignOutButton() {
  const router = useRouter();

  async function onSignOut() {
    await fetch('/api/session', { method: 'DELETE' });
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
