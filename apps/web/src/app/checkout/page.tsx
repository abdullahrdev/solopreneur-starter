import Link from 'next/link';
import { redirect } from 'next/navigation';
import { SiteHeader } from '@/components/site-header';
import { Button } from '@/components/ui/button';
import { getClientFeatureFlags } from '@/lib/features';

export default function CheckoutPage() {
  const flags = getClientFeatureFlags();
  if (!flags.cart) {
    redirect('/');
  }

  return (
    <>
      <SiteHeader />
      <main className="mx-auto flex min-h-[60vh] max-w-lg flex-col justify-center gap-4 p-6">
        <h1 className="text-2xl font-semibold">Checkout</h1>
        <p className="text-sm text-muted-foreground">
          Review your cart, then start payment with an enabled provider (Stripe
          / JazzCash / EasyPaisa).
        </p>
        <Button asChild>
          <Link href="/cart">Back to cart &amp; pay</Link>
        </Button>
      </main>
    </>
  );
}
