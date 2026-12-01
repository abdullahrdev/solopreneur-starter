import { redirect } from 'next/navigation';
import { CartClient } from '@/components/cart/cart-client';
import { getClientFeatureFlags } from '@/lib/features';
import { SiteHeader } from '@/components/site-header';

export default function CartPage() {
  const flags = getClientFeatureFlags();
  if (!flags.cart) {
    redirect('/');
  }

  return (
    <>
      <SiteHeader />
      <main className="p-6">
        <CartClient />
      </main>
    </>
  );
}
