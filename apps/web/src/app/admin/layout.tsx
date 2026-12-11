import Link from 'next/link';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { getApiUrl, getClientFeatureFlags } from '@/lib/features';
import { SESSION_COOKIE } from '@/lib/session';
import { SiteHeader } from '@/components/site-header';

export default async function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const flags = getClientFeatureFlags();
  if (!flags.adminDashboard) {
    redirect('/');
  }

  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (!token) {
    redirect('/signin');
  }

  const res = await fetch(`${getApiUrl()}/auth/me`, {
    headers: { Authorization: `Bearer ${token}` },
    cache: 'no-store',
  });
  if (!res.ok) {
    redirect('/signin');
  }
  const user = await res.json();
  if (user.role !== 'ADMIN') {
    return (
      <main className="flex min-h-screen items-center justify-center p-8">
        <div className="space-y-2 text-center">
          <h1 className="text-2xl font-semibold">403 — Admins only</h1>
          <Link href="/" className="text-sm underline">
            Back home
          </Link>
        </div>
      </main>
    );
  }

  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader />
      <div className="flex flex-1">
        <aside className="w-56 border-r p-4">
          <p className="mb-4 text-sm font-semibold">Admin</p>
          <nav className="flex flex-col gap-2 text-sm">
            <Link href="/admin">Overview</Link>
            <Link href="/admin">Users</Link>
            <Link href="/">Exit</Link>
          </nav>
        </aside>
        <div className="flex-1 p-6">{children}</div>
      </div>
    </div>
  );
}
