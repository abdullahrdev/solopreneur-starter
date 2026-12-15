'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { SignOutButton } from '@/components/sign-out-button';

function navClass(active: boolean) {
  return cn(
    'text-sm transition-colors hover:text-foreground',
    active
      ? 'font-semibold text-foreground'
      : 'font-normal text-muted-foreground',
  );
}

export function SiteNav({
  signedIn,
  role,
  showCart,
  showAdmin,
}: {
  signedIn: boolean;
  role: string | null;
  showCart: boolean;
  showAdmin: boolean;
}) {
  const pathname = usePathname();

  return (
    <div className="contents">
      <nav className="flex items-center gap-4">
        <Link href="/" className={navClass(pathname === '/')}>
          Starter
        </Link>
        {showCart && (
          <Link
            href="/cart"
            className={navClass(
              pathname === '/cart' || pathname.startsWith('/cart/'),
            )}
          >
            Cart
          </Link>
        )}
        {showAdmin && role === 'ADMIN' && (
          <Link
            href="/admin"
            className={navClass(
              pathname === '/admin' || pathname.startsWith('/admin/'),
            )}
          >
            Admin
          </Link>
        )}
      </nav>
      <div className="flex items-center gap-2">
        {signedIn ? (
          <>
            <Button
              asChild
              variant="ghost"
              size="sm"
              className={cn(
                pathname === '/settings' || pathname.startsWith('/settings/')
                  ? 'font-semibold'
                  : 'font-normal',
              )}
            >
              <Link href="/settings">Settings</Link>
            </Button>
            <SignOutButton />
          </>
        ) : (
          <>
            <Button
              asChild
              variant="ghost"
              size="sm"
              className={cn(
                pathname === '/signin' || pathname.startsWith('/signin/')
                  ? 'font-semibold'
                  : 'font-normal',
              )}
            >
              <Link href="/signin">Sign in</Link>
            </Button>
            <Button
              asChild
              size="sm"
              className={cn(
                pathname === '/signup' || pathname.startsWith('/signup/')
                  ? 'font-semibold'
                  : 'font-normal',
              )}
            >
              <Link href="/signup">Sign up</Link>
            </Button>
          </>
        )}
      </div>
    </div>
  );
}
