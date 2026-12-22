'use client';

import { useCallback, useEffect, useState } from 'react';
import type { AuthUser, OtpRequestResponse } from '@starter/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { getApiUrl } from '@/lib/features';

async function getAccessToken(): Promise<string | null> {
  const res = await fetch('/api/session', { cache: 'no-store' });
  if (!res.ok) return null;
  const data = await res.json();
  return data.accessToken ?? null;
}

function apiErrorMessage(data: unknown, fallback: string) {
  if (!data || typeof data !== 'object' || !('message' in data)) {
    return fallback;
  }
  const message = (data as { message?: unknown }).message;
  if (typeof message === 'string' && message.trim()) {
    return message;
  }
  if (Array.isArray(message) && message.length > 0) {
    return message.map(String).join(', ');
  }
  return fallback;
}

export function SettingsEmailForm() {
  const apiUrl = getApiUrl();
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const [newEmail, setNewEmail] = useState('');
  const [challengeId, setChallengeId] = useState('');
  const [code, setCode] = useState('');

  const load = useCallback(async () => {
    setError(null);
    const accessToken = await getAccessToken();
    setToken(accessToken);
    if (!accessToken) {
      setUser(null);
      return null;
    }
    const res = await fetch(`${apiUrl}/auth/me`, {
      headers: { Authorization: `Bearer ${accessToken}` },
      cache: 'no-store',
    });
    if (!res.ok) {
      setUser(null);
      setError('Could not load account');
      return null;
    }
    const me = (await res.json()) as AuthUser;
    setUser(me);
    return me;
  }, [apiUrl]);

  useEffect(() => {
    void load();
  }, [load]);

  async function api(path: string, json: unknown) {
    if (!token) throw new Error('Not signed in');
    const res = await fetch(`${apiUrl}${path}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(json),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(apiErrorMessage(data, 'Request failed'));
    }
    return data;
  }

  async function requestEmailChange() {
    setLoading(true);
    setError(null);
    setMessage(null);
    try {
      const trimmed = newEmail.trim();
      if (!trimmed) throw new Error('email is required');
      const result = (await api('/auth/me/email/request', {
        email: trimmed,
      })) as OtpRequestResponse;
      setChallengeId(result.challengeId);
      setCode('');
      setMessage('OTP sent to the new email');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'OTP request failed');
    } finally {
      setLoading(false);
    }
  }

  async function verifyEmailChange() {
    setLoading(true);
    setError(null);
    setMessage(null);
    try {
      if (!challengeId || !code.trim()) {
        throw new Error('challengeId and code are required');
      }
      await api('/auth/me/email/verify', {
        challengeId,
        code: code.trim(),
      });
      setChallengeId('');
      setCode('');
      setNewEmail('');
      const refreshed = await load();
      if (!refreshed) {
        throw new Error('Email updated, but the account could not be reloaded');
      }
      setMessage('Email updated');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Verify failed');
    } finally {
      setLoading(false);
    }
  }

  if (!token || !user) {
    return (
      <p className="text-sm text-muted-foreground">
        Sign in to change the email on your account.
      </p>
    );
  }

  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <p className="text-sm text-muted-foreground">Current email</p>
        <p className="text-sm font-medium">{user.email ?? 'Not set'}</p>
      </div>

      <div className="space-y-2">
        <Label htmlFor="new-email">New email</Label>
        <Input
          id="new-email"
          type="email"
          autoComplete="email"
          value={newEmail}
          onChange={(e) => setNewEmail(e.target.value)}
        />
      </div>

      <Button
        onClick={requestEmailChange}
        disabled={loading || !newEmail.trim()}
      >
        Send OTP
      </Button>

      {challengeId && (
        <div className="space-y-2">
          <Label htmlFor="email-change-code">Code</Label>
          <Input
            id="email-change-code"
            inputMode="numeric"
            autoComplete="one-time-code"
            value={code}
            onChange={(e) => setCode(e.target.value)}
          />
          <Button
            onClick={verifyEmailChange}
            disabled={loading || !code.trim()}
          >
            Verify OTP
          </Button>
        </div>
      )}

      {message && <p className="text-sm text-green-700">{message}</p>}
      {error && <p className="text-sm text-destructive">{error}</p>}
    </div>
  );
}
