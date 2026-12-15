'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  type CartDto,
  type CartItemDto,
  type PaymentProviderId,
  type ProductDto,
} from '@starter/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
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

function stockLabel(stock: number) {
  return stock <= 0 ? 'Out of Stock' : `${stock} in stock`;
}

function keepItemOrder(previous: CartItemDto[], next: CartItemDto[]) {
  const byId = new Map(next.map((item) => [item.id, item]));
  const kept = previous.flatMap((item) => {
    const updated = byId.get(item.id);
    return updated ? [updated] : [];
  });
  const seen = new Set(kept.map((item) => item.id));
  return [...kept, ...next.filter((item) => !seen.has(item.id))];
}

function formatMoney(cents: number, currency: string) {
  return `${(cents / 100).toFixed(2)} ${currency.toUpperCase()}`;
}

async function getAccessToken(): Promise<string | null> {
  const res = await fetch('/api/session', { cache: 'no-store' });
  if (!res.ok) return null;
  const data = await res.json();
  return data.accessToken ?? null;
}

export function CartClient() {
  const apiUrl = getApiUrl();
  const providers = useMemo(() => getClientPaymentProviders(), []);
  const [cart, setCart] = useState<CartDto | null>(null);
  const [products, setProducts] = useState<ProductDto[]>([]);
  const [provider, setProvider] = useState<PaymentProviderId>(
    providers[0] ?? 'stripe',
  );
  const [couponCode, setCouponCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [updating, setUpdating] = useState(false);
  const [checkingOut, setCheckingOut] = useState(false);
  const [paymentConfirmed, setPaymentConfirmed] = useState(false);
  const catalog = useMemo(
    () =>
      [...products].sort(
        (a, b) => a.name.localeCompare(b.name) || a.key.localeCompare(b.key),
      ),
    [products],
  );
  const stockByKey = useMemo(
    () => new Map(products.map((product) => [product.key, product.stock])),
    [products],
  );

  const applyCart = useCallback((data: CartDto) => {
    setCart((current) => ({
      ...data,
      items: current ? keepItemOrder(current.items, data.items) : data.items,
    }));
  }, []);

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
    applyCart(data);
  }, [apiFetch, applyCart]);

  const refreshProducts = useCallback(async () => {
    const res = await apiFetch('/products');
    const data = await res.json();
    if (!res.ok) throw new Error(data.message ?? 'Failed to load products');
    setProducts(data);
  }, [apiFetch]);

  useEffect(() => {
    let active = true;
    (async () => {
      const params = new URLSearchParams(window.location.search);
      const checkout = params.get('checkout');
      const paymentId = params.get('paymentId');
      try {
        if (checkout === 'success' && paymentId) {
          const res = await apiFetch(
            `/billing/payments/${encodeURIComponent(paymentId)}`,
          );
          const payment = await res.json();
          if (active && res.ok && payment.status === 'completed') {
            setPaymentConfirmed(true);
          }
        }
        if (!active) return;
        await refresh();
        await refreshProducts();
      } catch (e) {
        if (active) {
          setError(e instanceof Error ? e.message : 'Failed to load cart');
        }
      } finally {
        if (active && checkout === 'success') {
          window.history.replaceState(null, '', '/cart');
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [apiFetch, refresh, refreshProducts]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('checkout') !== 'cancelled') return;
    const paymentId = params.get('paymentId');
    if (!paymentId) return;
    let active = true;
    apiFetch('/cart/checkout/cancel', {
      method: 'POST',
      body: JSON.stringify({ paymentId }),
    })
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok) throw new Error(data.message ?? 'Could not release stock');
        if (active) applyCart(data);
        await refreshProducts();
      })
      .catch((e) => {
        if (active) {
          setError(e instanceof Error ? e.message : 'Could not release stock');
        }
      })
      .finally(() => {
        if (active) window.history.replaceState(null, '', '/cart');
      });
    return () => {
      active = false;
    };
  }, [apiFetch, applyCart, refreshProducts]);

  async function addProduct(productKey: string) {
    setUpdating(true);
    setError(null);
    try {
      const res = await apiFetch('/cart/items', {
        method: 'POST',
        body: JSON.stringify({ productKey, quantity: 1 }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message ?? 'Add failed');
      applyCart(data);
      await refreshProducts();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Add failed');
    } finally {
      setUpdating(false);
    }
  }

  async function updateQty(itemId: string, quantity: number) {
    if (quantity < 1) {
      await removeItem(itemId);
      return;
    }
    setUpdating(true);
    setError(null);
    try {
      const res = await apiFetch(`/cart/items/${itemId}`, {
        method: 'PATCH',
        body: JSON.stringify({ quantity }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message ?? 'Update failed');
      applyCart(data);
      await refreshProducts();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Update failed');
    } finally {
      setUpdating(false);
    }
  }

  async function applyCoupon() {
    setUpdating(true);
    setError(null);
    try {
      const res = await apiFetch('/cart/coupon', {
        method: 'POST',
        body: JSON.stringify({ code: couponCode }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message ?? 'Coupon is invalid');
      applyCart(data);
      setCouponCode('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Coupon is invalid');
    } finally {
      setUpdating(false);
    }
  }

  async function removeCoupon() {
    setUpdating(true);
    setError(null);
    try {
      const res = await apiFetch('/cart/coupon', { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message ?? 'Could not remove coupon');
      applyCart(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not remove coupon');
    } finally {
      setUpdating(false);
    }
  }

  async function removeItem(itemId: string) {
    setUpdating(true);
    setError(null);
    try {
      const res = await apiFetch(`/cart/items/${itemId}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message ?? 'Remove failed');
      applyCart(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Remove failed');
    } finally {
      setUpdating(false);
    }
  }

  async function checkout() {
    setCheckingOut(true);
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
      await refreshProducts().catch(() => undefined);
    } finally {
      setCheckingOut(false);
    }
  }

  return (
    <div className="mx-auto w-full max-w-2xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Cart</h1>
        <p className="text-sm text-muted-foreground">
          Catalog products with stock checks
        </p>
        {paymentConfirmed && (
          <p className="mt-3 text-sm font-medium">Payment confirmed</p>
        )}
      </div>

      <section className="space-y-2">
        <h2 className="text-sm font-medium">Add product</h2>
        <div className="flex flex-wrap gap-2">
          {catalog.map((p) => (
            <Button
              key={p.key}
              variant="outline"
              size="sm"
              disabled={updating || p.stock <= 0}
              onClick={() => addProduct(p.key)}
            >
              {p.name} (${(p.unitAmount / 100).toFixed(2)}) ·{' '}
              {stockLabel(p.stock)}
            </Button>
          ))}
        </div>
        {!products.length && (
          <p className="text-sm text-muted-foreground">
            No products in the catalog.
          </p>
        )}
      </section>

      <section className="space-y-3">
        {(cart?.items ?? []).map((item) => {
          const available = stockByKey.get(item.productKey);
          const outOfStock = available !== undefined && available <= 0;
          return (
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
                {outOfStock && (
                  <p className="text-xs text-destructive">Out of Stock</p>
                )}
              </div>
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={updating}
                  onClick={() => updateQty(item.id, item.quantity - 1)}
                >
                  -
                </Button>
                <span className="w-6 text-center text-sm">{item.quantity}</span>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={updating}
                  onClick={() => updateQty(item.id, item.quantity + 1)}
                >
                  +
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={updating}
                  onClick={() => removeItem(item.id)}
                >
                  Delete
                </Button>
              </div>
            </div>
          );
        })}
        {!cart?.items.length && (
          <p className="text-sm text-muted-foreground">Cart is empty.</p>
        )}
      </section>

      {!!cart?.items.length && (
        <section className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <Input
              aria-label="Coupon code"
              value={couponCode}
              onChange={(event) => setCouponCode(event.target.value)}
              placeholder="Coupon code"
              className="max-w-xs"
            />
            <Button
              type="button"
              variant="outline"
              disabled={updating || !couponCode.trim()}
              onClick={applyCoupon}
            >
              Apply
            </Button>
            {cart.couponCode && (
              <Button
                type="button"
                variant="outline"
                disabled={updating}
                onClick={removeCoupon}
              >
                Remove
              </Button>
            )}
          </div>
          {cart.couponCode && (
            <p className="text-sm text-muted-foreground">
              Applied: {cart.couponCode}
            </p>
          )}
          {cart.couponError && (
            <p className="text-sm text-destructive">{cart.couponError}</p>
          )}
          <div className="space-y-1 text-sm">
            <p>Subtotal: {formatMoney(cart.subtotal, cart.currency)}</p>
            <p>Discount: {formatMoney(cart.discount, cart.currency)}</p>
            <p>Tax: {formatMoney(cart.tax, cart.currency)}</p>
            <p className="font-medium">
              Total: {formatMoney(cart.totalAmount, cart.currency)}
            </p>
          </div>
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
            <Button
              onClick={checkout}
              disabled={checkingOut || !providers.length}
            >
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
