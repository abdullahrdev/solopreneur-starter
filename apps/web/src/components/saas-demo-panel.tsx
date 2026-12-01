'use client';

import { useCallback, useMemo, useState } from 'react';
import type {
  AuthTokenResponse,
  CheckoutResponse,
  OtpChannelId,
  OtpRequestResponse,
  PaymentProviderId,
} from '@starter/shared';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import {
  getApiUrl,
  getClientOtpChannels,
  getClientPaymentProviders,
} from '@/lib/features';

export function SaasDemoPanel() {
  const apiUrl = getApiUrl();
  const paymentProviders = useMemo(() => getClientPaymentProviders(), []);
  const otpChannels = useMemo(() => getClientOtpChannels(), []);

  const [channel, setChannel] = useState<OtpChannelId>(
    otpChannels[0] ?? 'email',
  );
  const [destination, setDestination] = useState('');
  const [challengeId, setChallengeId] = useState('');
  const [code, setCode] = useState('');
  const [auth, setAuth] = useState<AuthTokenResponse | null>(null);
  const [provider, setProvider] = useState<PaymentProviderId>(
    paymentProviders[0] ?? 'stripe',
  );
  const [checkout, setCheckout] = useState<CheckoutResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const requestOtp = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`${apiUrl}/auth/otp/request`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ channel, destination }),
      });
      const data = (await res.json()) as OtpRequestResponse & {
        message?: string;
      };
      if (!res.ok) {
        throw new Error(data.message ?? 'OTP request failed');
      }
      setChallengeId(data.challengeId);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'OTP request failed');
    } finally {
      setLoading(false);
    }
  }, [apiUrl, channel, destination]);

  const verifyOtp = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`${apiUrl}/auth/otp/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ challengeId, code }),
      });
      const data = (await res.json()) as AuthTokenResponse & {
        message?: string;
      };
      if (!res.ok) {
        throw new Error(data.message ?? 'OTP verify failed');
      }
      setAuth(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'OTP verify failed');
    } finally {
      setLoading(false);
    }
  }, [apiUrl, challengeId, code]);

  const startCheckout = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`${apiUrl}/billing/checkout`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider,
          amount: provider === 'stripe' ? 500 : 50000,
          currency: provider === 'stripe' ? 'usd' : 'pkr',
          description: 'Starter demo payment',
          userId: auth?.user.id,
        }),
      });
      const data = (await res.json()) as CheckoutResponse & {
        message?: string;
      };
      if (!res.ok) {
        throw new Error(data.message ?? 'Checkout failed');
      }
      setCheckout(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Checkout failed');
    } finally {
      setLoading(false);
    }
  }, [apiUrl, auth?.user.id, provider]);

  return (
    <Card className="w-full max-w-md">
      <CardHeader>
        <CardTitle>Payments & OTP</CardTitle>
        <CardDescription>
          Enabled via <code className="text-xs">pnpm configure</code>.
          Providers: {paymentProviders.join(', ') || 'none'}. OTP:{' '}
          {otpChannels.join(', ') || 'none'}.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        <section className="space-y-3">
          <h2 className="text-sm font-medium">Request OTP</h2>
          <select
            className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm"
            value={channel}
            onChange={(e) => setChannel(e.target.value as OtpChannelId)}
            disabled={otpChannels.length === 0}
          >
            {otpChannels.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          <Input
            placeholder={
              channel === 'email' ? 'you@example.com' : '+923001234567'
            }
            value={destination}
            onChange={(e) => setDestination(e.target.value)}
          />
          <Button
            onClick={requestOtp}
            disabled={loading || otpChannels.length === 0}
          >
            Send code
          </Button>
          {challengeId && (
            <p className="text-xs text-muted-foreground">
              Challenge: {challengeId}
            </p>
          )}
        </section>

        <section className="space-y-3">
          <h2 className="text-sm font-medium">Verify OTP</h2>
          <Input
            placeholder="6-digit code"
            value={code}
            onChange={(e) => setCode(e.target.value)}
          />
          <Button onClick={verifyOtp} disabled={loading || !challengeId}>
            Verify
          </Button>
          {auth && (
            <p className="text-xs text-muted-foreground break-all">
              Signed in as {auth.user.email ?? auth.user.phone} — token issued
            </p>
          )}
        </section>

        <section className="space-y-3">
          <h2 className="text-sm font-medium">Checkout</h2>
          <select
            className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm"
            value={provider}
            onChange={(e) => setProvider(e.target.value as PaymentProviderId)}
            disabled={paymentProviders.length === 0}
          >
            {paymentProviders.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
          <Button
            onClick={startCheckout}
            disabled={loading || paymentProviders.length === 0}
          >
            Create checkout
          </Button>
          {checkout && (
            <div className="space-y-2 text-xs">
              <p className="text-muted-foreground">
                Payment {checkout.paymentId} via {checkout.provider}
              </p>
              {checkout.checkoutUrl.startsWith('http') ? (
                <a
                  className="text-primary underline"
                  href={checkout.checkoutUrl}
                  target="_blank"
                  rel="noreferrer"
                >
                  Open checkout
                </a>
              ) : (
                <p className="text-muted-foreground">
                  Hosted wallet form ready (data URL). Open from API response in
                  a new tab if needed.
                </p>
              )}
            </div>
          )}
        </section>

        {error && <p className="text-sm text-destructive">{error}</p>}
      </CardContent>
    </Card>
  );
}
