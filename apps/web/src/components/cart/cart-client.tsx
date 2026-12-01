'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  DEMO_PRODUCTS,
  type CartDto,
  type PaymentProviderId,
} from '@starter/shared';
import { Button } from '@/components/ui/button';
import { getApiUrl, getClientPaymentProviders } from '@/lib/features';
import { GUEST_SESSION_COOKIE } from '@/lib/session';

function ensureGuestSessionId() {
  const match = document.cookie
    .split('; ')
    .find((row) => row.startsWith(`${GUEST_SESSION_COOKIE}=`));
  if (match) return match.split('=')[1];
  const id = crypto.randomUUID();
  document.cookie = `${GUEST_SESSION_COOKIE}=${id}; path=/; max-age=${60 * 60 * 24 * 30}; samesite=lax`;
  return id;
}

async function getAccessToken(): Promise<string | null> {
  const res = await fetch('/api/auth/session', { cache: 'no-store' });
  if (!res.ok) return null;
  const data = await res.json();
  return data.accessToken ?? null;
}

export function CartClient() {
  const apiUrl = getApiUrl();
  const providers = useMemo(() => getClientPaymentProviders(), []);
  const [cart, setCart] = useState<CartDto | null>(null);
  const [provider, setProvider] = useState<PaymentProviderId>(
    providers[0] ?? 'stripe',
  );
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const apiFetch = useCallback(
    async (path: string, init?: RequestInit) => {
      const token = await getAccessToken();
      const sessionId = ensureGuestSessionId();
      const headers = new Headers(init?.headers);
      headers.set('Content-Type', 'application/json');
      headers.set('x-session-id', sessionId);
      if (token) headers.set('Authorization', `Bearer ${token}`);
      return fetch(`${apiUrl}${path}`, { ...init, headers });
    },
    [apiUrl],
  );

  const refresh = useCallback(async () => {
    const res = await apiFetch('/cart');
    const data = await res.json();
    if (!res.ok) throw new Error(data.message ?? 'Failed to load cart');
    setCart(data);
  }, [apiFetch]);

  useEffect(() => {
    refresh().catch((e) =>
      setError(e instanceof Error ? e.message : 'Failed to load cart'),
    );
  }, [refresh]);

  async function addProduct(productKey: string) {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch('/cart/items', {
        method: 'POST',
        body: JSON.stringify({ productKey, quantity: 1 }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message ?? 'Add failed');
      setCart(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Add failed');
    } finally {
      setLoading(false);
    }
  }

  async function updateQty(itemId: string, quantity: number) {
    setLoading(true);
    try {
      const res = await apiFetch(`/cart/items/${itemId}`, {
        method: 'PATCH',
        body: JSON.stringify({ quantity }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message ?? 'Update failed');
      setCart(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Update failed');
    } finally {
      setLoading(false);
    }
  }

  async function checkout() {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch('/cart/checkout', {
        method: 'POST',
        body: JSON.stringify({ provider }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message ?? 'Checkout failed');
      if (
        typeof data.checkoutUrl === 'string' &&
        data.checkoutUrl.startsWith('http')
      ) {
        window.location.href = data.checkoutUrl;
        return;
      }
      setError(
        'Checkout created — open the provider URL from the API response.',
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Checkout failed');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="mx-auto w-full max-w-2xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Cart</h1>
        <p className="text-sm text-muted-foreground">
          Demo products → existing billing checkout
        </p>
      </div>

      <section className="space-y-2">
        <h2 className="text-sm font-medium">Add product</h2>
        <div className="flex flex-wrap gap-2">
          {DEMO_PRODUCTS.map((p) => (
            <Button
              key={p.key}
              variant="outline"
              size="sm"
              disabled={loading}
              onClick={() => addProduct(p.key)}
            >
              {p.name} (${(p.unitAmount / 100).toFixed(2)})
            </Button>
          ))}
        </div>
      </section>

      <section className="space-y-3">
        {(cart?.items ?? []).map((item) => (
          <div
            key={item.id}
            className="flex items-center justify-between gap-4 border-b py-2"
          >
            <div>
              <p className="font-medium">{item.name}</p>
              <p className="text-xs text-muted-foreground">
                {(item.unitAmount / 100).toFixed(2)}{' '}
                {item.currency.toUpperCase()}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                variant="outline"
                onClick={() => updateQty(item.id, item.quantity - 1)}
              >
                -
              </Button>
              <span className="w-6 text-center text-sm">{item.quantity}</span>
              <Button
                size="sm"
                variant="outline"
                onClick={() => updateQty(item.id, item.quantity + 1)}
              >
                +
              </Button>
            </div>
          </div>
        ))}
        {!cart?.items.length && (
          <p className="text-sm text-muted-foreground">Cart is empty.</p>
        )}
      </section>

      {!!cart?.items.length && (
        <section className="space-y-3">
          <p className="text-sm font-medium">
            Total: {(cart.totalAmount / 100).toFixed(2)}{' '}
            {cart.currency.toUpperCase()}
          </p>
          <select
            className="flex h-9 w-full max-w-xs rounded-md border border-input bg-transparent px-3 text-sm"
            value={provider}
            onChange={(e) => setProvider(e.target.value as PaymentProviderId)}
          >
            {providers.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
          <div className="flex gap-2">
            <Button onClick={checkout} disabled={loading || !providers.length}>
              Checkout
            </Button>
            <Button asChild variant="outline">
              <Link href="/checkout">Checkout page</Link>
            </Button>
          </div>
        </section>
      )}

      {error && <p className="text-sm text-destructive">{error}</p>}
    </div>
  );
}
