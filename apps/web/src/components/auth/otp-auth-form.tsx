'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { signIn } from 'next-auth/react';
import type { OtpChannelId, OtpPurpose } from '@starter/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  getApiUrl,
  getClientFeatureFlags,
  getClientOtpChannels,
} from '@/lib/features';

type Props = {
  purpose: OtpPurpose;
  title: string;
  subtitle: string;
};

export function OtpAuthForm({ purpose, title, subtitle }: Props) {
  const router = useRouter();
  const apiUrl = getApiUrl();
  const channels = useMemo(() => getClientOtpChannels(), []);
  const flags = useMemo(() => getClientFeatureFlags(), []);
  const [channel, setChannel] = useState<OtpChannelId>(channels[0] ?? 'email');
  const [destination, setDestination] = useState('');
  const [challengeId, setChallengeId] = useState('');
  const [code, setCode] = useState('');
  const [resetToken, setResetToken] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function requestCode() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`${apiUrl}/auth/otp/request`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ channel, destination, purpose }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message ?? 'Request failed');
      setChallengeId(data.challengeId);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Request failed');
    } finally {
      setLoading(false);
    }
  }

  async function verifyCode() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`${apiUrl}/auth/otp/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ challengeId, code }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message ?? 'Verify failed');

      await fetch('/api/auth/session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accessToken: data.accessToken }),
      });

      if (purpose === 'forgot_password' && data.resetToken) {
        setResetToken(data.resetToken);
        return;
      }

      router.push(data.user?.role === 'ADMIN' ? '/admin' : '/');
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Verify failed');
    } finally {
      setLoading(false);
    }
  }

  async function submitPasswordReset() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`${apiUrl}/auth/password/reset`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ resetToken, password }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message ?? 'Reset failed');
      await fetch('/api/auth/session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accessToken: data.accessToken }),
      });
      router.push('/');
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Reset failed');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="mx-auto w-full max-w-md space-y-6 rounded-lg border p-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p>
      </div>

      {!resetToken && (
        <div className="space-y-4">
          {channels.length > 1 && (
            <div className="space-y-2">
              <Label>Channel</Label>
              <select
                className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm"
                value={channel}
                onChange={(e) => setChannel(e.target.value as OtpChannelId)}
              >
                {channels.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div className="space-y-2">
            <Label>{channel === 'email' ? 'Email' : 'Phone'}</Label>
            <Input
              value={destination}
              onChange={(e) => setDestination(e.target.value)}
              placeholder={
                channel === 'email' ? 'you@example.com' : '+923001234567'
              }
            />
          </div>
          <Button onClick={requestCode} disabled={loading || !destination}>
            Send code
          </Button>

          {challengeId && (
            <div className="space-y-2">
              <Label>Code</Label>
              <Input
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="6-digit code"
              />
              <Button onClick={verifyCode} disabled={loading || !code}>
                Verify
              </Button>
            </div>
          )}
        </div>
      )}

      {resetToken && (
        <div className="space-y-2">
          <Label>New password</Label>
          <Input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="At least 8 characters"
          />
          <Button
            onClick={submitPasswordReset}
            disabled={loading || password.length < 8}
          >
            Save password
          </Button>
        </div>
      )}

      {(flags.oauthGoogle || flags.oauthApple) &&
        purpose !== 'forgot_password' && (
          <div className="space-y-2">
            <p className="text-xs text-muted-foreground">Or continue with</p>
            <div className="flex gap-2">
              {flags.oauthGoogle && (
                <Button
                  variant="outline"
                  onClick={() =>
                    signIn('google', { callbackUrl: '/oauth/callback' })
                  }
                >
                  Google
                </Button>
              )}
              {flags.oauthApple && (
                <Button
                  variant="outline"
                  onClick={() =>
                    signIn('apple', { callbackUrl: '/oauth/callback' })
                  }
                >
                  Apple
                </Button>
              )}
            </div>
          </div>
        )}

      <div className="flex gap-3 text-sm text-muted-foreground">
        {purpose !== 'signin' && (
          <Link className="underline" href="/signin">
            Sign in
          </Link>
        )}
        {purpose !== 'signup' && (
          <Link className="underline" href="/signup">
            Sign up
          </Link>
        )}
        {purpose !== 'forgot_password' && (
          <Link className="underline" href="/forgot-password">
            Forgot password
          </Link>
        )}
      </div>

      {error && <p className="text-sm text-destructive">{error}</p>}
    </div>
  );
}
