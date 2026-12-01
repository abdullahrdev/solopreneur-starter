import Link from 'next/link';
import { HealthPanel } from '@/components/health-panel';
import { SaasDemoPanel } from '@/components/saas-demo-panel';
import { SiteHeader } from '@/components/site-header';
import { Button } from '@/components/ui/button';
import { getClientFeatureFlags } from '@/lib/features';

export default function HomePage() {
  const flags = getClientFeatureFlags();

  return (
    <>
      <SiteHeader />
      <main className="flex min-h-screen flex-col items-center justify-center gap-8 p-8">
        <div className="text-center">
          <h1 className="text-3xl font-bold tracking-tight">Starter</h1>
          <p className="mt-2 text-muted-foreground">
            Auth · RBAC · Cart · Feature flags scaffold
          </p>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            <Button asChild variant="outline" size="sm">
              <Link href="/signin">Sign in</Link>
            </Button>
            {flags.cart && (
              <Button asChild variant="outline" size="sm">
                <Link href="/cart">Cart</Link>
              </Button>
            )}
            {flags.adminDashboard && (
              <Button asChild variant="outline" size="sm">
                <Link href="/admin">Admin</Link>
              </Button>
            )}
          </div>
        </div>
        <div className="flex w-full max-w-4xl flex-col items-stretch justify-center gap-6 md:flex-row md:items-start">
          <HealthPanel />
          <SaasDemoPanel />
        </div>
      </main>
    </>
  );
}
