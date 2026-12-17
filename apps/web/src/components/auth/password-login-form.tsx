'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import type { PasswordLoginResponse } from '@starter/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { getApiUrl } from '@/lib/features';

export function PasswordLoginForm() {
  const router = useRouter();
  const apiUrl = getApiUrl();
  const [destination, setDestination] = useState('');
  const [password, setPassword] = useState('');
  const [mfaToken, setMfaToken] = useState('');
  const [challengeId, setChallengeId] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function establishSession(
    accessToken: string,
    refreshToken: string,
    role?: string,
  ) {
    await fetch('/api/session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ accessToken, refreshToken }),
    });
    router.push(role === 'ADMIN' ? '/admin' : '/');
    router.refresh();
  }

  async function login() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`${apiUrl}/auth/password/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ destination, password }),
      });
      const data = (await res.json()) as PasswordLoginResponse & {
        message?: string | string[];
      };
      if (!res.ok) {
        const message = Array.isArray(data.message)
          ? data.message.join(', ')
          : (data.message ?? 'Login failed');
        throw new Error(message);
      }
      if ('mfaRequired' in data && data.mfaRequired) {
        setMfaToken(data.mfaToken);
        setChallengeId(data.challengeId);
        return;
      }
      if ('accessToken' in data && 'refreshToken' in data) {
        await establishSession(
          data.accessToken,
          data.refreshToken,
          data.user?.role,
        );
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Login failed');
    } finally {
      setLoading(false);
    }
  }

  async function verifyMfa() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`${apiUrl}/auth/otp/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ challengeId, code, mfaToken }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.message ?? 'MFA verification failed');
      }
      if (!data.accessToken || !data.refreshToken) {
        throw new Error('MFA verification failed');
      }
      await establishSession(
        data.accessToken,
        data.refreshToken,
        data.user?.role,
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : 'MFA verification failed');
    } finally {
      setLoading(false);
    }
  }

  if (mfaToken) {
    return (
      <div className="space-y-4">
        <p className="text-sm text-muted-foreground">
          Enter the OTP sent to your account to finish signing in.
        </p>
        <div className="space-y-2">
          <Label>Code</Label>
          <Input
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder="6-digit code"
          />
        </div>
        <Button onClick={verifyMfa} disabled={loading || !code}>
          Verify OTP
        </Button>
        {error && <p className="text-sm text-destructive">{error}</p>}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <Label>Email or phone</Label>
        <Input
          value={destination}
          onChange={(e) => setDestination(e.target.value)}
          placeholder="you@example.com or +923001234567"
        />
      </div>
      <div className="space-y-2">
        <Label>Password</Label>
        <Input
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </div>
      <Button onClick={login} disabled={loading || !destination || !password}>
        Sign in with password
      </Button>
      {error && <p className="text-sm text-destructive">{error}</p>}
    </div>
  );
}
