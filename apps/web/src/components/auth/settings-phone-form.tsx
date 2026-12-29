'use client';

import { useCallback, useEffect, useState } from 'react';
import type { AuthUser, OtpRequestResponse } from '@starter/shared';
import { PhoneChangeReauthModal } from '@/components/auth/phone-change-reauth-modal';
import {
  composePhoneOrThrow,
  PhoneNumberFields,
} from '@/components/auth/phone-number-fields';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { getApiUrl } from '@/lib/features';
import { PHONE_REAUTH_TOKEN_KEY } from '@/lib/phone-reauth';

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
  if (typeof message === 'string' && message.trim()) return message;
  if (Array.isArray(message) && message.length > 0) {
    return message.map(String).join(', ');
  }
  return fallback;
}

export function SettingsPhoneForm() {
  const apiUrl = getApiUrl();
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const [changing, setChanging] = useState(false);
  const [reauthOpen, setReauthOpen] = useState(false);
  const [reauthToken, setReauthToken] = useState('');
  const [country, setCountry] = useState('PK');
  const [nationalNumber, setNationalNumber] = useState('');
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

  useEffect(() => {
    const stored = sessionStorage.getItem(PHONE_REAUTH_TOKEN_KEY);
    if (stored) {
      setReauthToken(stored);
      setChanging(true);
      sessionStorage.removeItem(PHONE_REAUTH_TOKEN_KEY);
    }
  }, []);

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

  function startChange() {
    setError(null);
    setMessage(null);
    setChallengeId('');
    setCode('');
    setNationalNumber('');
    if (reauthToken) {
      setChanging(true);
      return;
    }
    setReauthOpen(true);
  }

  async function requestPhoneChange() {
    setLoading(true);
    setError(null);
    setMessage(null);
    try {
      const phone = composePhoneOrThrow(country, nationalNumber);
      const result = (await api('/auth/me/phone/request', {
        phone,
        ...(user?.phone ? { reauthToken } : {}),
      })) as OtpRequestResponse;
      setChallengeId(result.challengeId);
      setCode('');
      setMessage('OTP sent to the new phone on WhatsApp');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'OTP request failed');
    } finally {
      setLoading(false);
    }
  }

  async function verifyPhoneChange() {
    setLoading(true);
    setError(null);
    setMessage(null);
    try {
      if (!challengeId || !code.trim()) {
        throw new Error('challengeId and code are required');
      }
      await api('/auth/me/phone/verify', {
        challengeId,
        code: code.trim(),
        ...(user?.phone ? { reauthToken } : {}),
      });
      setChallengeId('');
      setCode('');
      setNationalNumber('');
      setChanging(false);
      setReauthToken('');
      const refreshed = await load();
      if (!refreshed) {
        throw new Error('Phone updated, but the account could not be reloaded');
      }
      setMessage('Phone updated');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Verify failed');
    } finally {
      setLoading(false);
    }
  }

  if (!token || !user) {
    return (
      <p className="text-sm text-muted-foreground">
        Sign in to manage the phone on your account.
      </p>
    );
  }

  const showForm = !user.phone || changing;

  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <p className="text-sm text-muted-foreground">Current phone</p>
        <p className="text-sm font-medium">{user.phone ?? 'Not set'}</p>
      </div>

      {user.phone && !changing ? (
        <Button onClick={startChange}>Change Phone</Button>
      ) : null}

      {showForm ? (
        <div className="space-y-4">
          <PhoneNumberFields
            country={country}
            nationalNumber={nationalNumber}
            onCountryChange={setCountry}
            onNationalNumberChange={setNationalNumber}
            disabled={loading}
          />
          <Button
            onClick={requestPhoneChange}
            disabled={loading || !nationalNumber.trim()}
          >
            Send OTP
          </Button>
          {challengeId ? (
            <div className="space-y-2">
              <Label htmlFor="phone-change-code">Code</Label>
              <Input
                id="phone-change-code"
                inputMode="numeric"
                autoComplete="one-time-code"
                value={code}
                onChange={(e) => setCode(e.target.value)}
              />
              <Button
                onClick={verifyPhoneChange}
                disabled={loading || !code.trim()}
              >
                Verify OTP
              </Button>
            </div>
          ) : null}
          {user.phone ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setChanging(false);
                setChallengeId('');
                setCode('');
                setNationalNumber('');
              }}
            >
              Cancel
            </Button>
          ) : null}
        </div>
      ) : null}

      {reauthOpen ? (
        <PhoneChangeReauthModal
          accessToken={token}
          onCancel={() => setReauthOpen(false)}
          onComplete={(nextToken) => {
            setReauthToken(nextToken);
            setReauthOpen(false);
            setChanging(true);
          }}
        />
      ) : null}

      {message && <p className="text-sm text-green-700">{message}</p>}
      {error && <p className="text-sm text-destructive">{error}</p>}
    </div>
  );
}
