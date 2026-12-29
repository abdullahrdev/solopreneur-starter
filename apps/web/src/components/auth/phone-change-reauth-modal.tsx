'use client';

import { useState } from 'react';
import { signIn } from 'next-auth/react';
import type {
  OtpChannelId,
  PhoneReauthIdentifyResponse,
  PhoneReauthMethod,
  PhoneReauthResponse,
} from '@starter/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { getApiUrl, getClientFeatureFlags } from '@/lib/features';
import { PHONE_REAUTH_PENDING_KEY } from '@/lib/phone-reauth';

type Props = {
  accessToken: string;
  onCancel: () => void;
  onComplete: (reauthToken: string) => void;
};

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

export function PhoneChangeReauthModal({
  accessToken,
  onCancel,
  onComplete,
}: Props) {
  const apiUrl = getApiUrl();
  const googleEnabled = getClientFeatureFlags().oauthGoogle;
  const [email, setEmail] = useState('');
  const [method, setMethod] = useState<PhoneReauthMethod | null>(null);
  const [password, setPassword] = useState('');
  const [challengeId, setChallengeId] = useState('');
  const [code, setCode] = useState('');
  const [mfa, setMfa] = useState<{
    mfaToken: string;
    challengeId: string;
    channel: OtpChannelId;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function api(path: string, json?: unknown) {
    const res = await fetch(`${apiUrl}${path}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: json !== undefined ? JSON.stringify(json) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(apiErrorMessage(data, 'Request failed'));
    }
    return data;
  }

  function handleReauthResult(data: PhoneReauthResponse) {
    if ('mfaRequired' in data && data.mfaRequired) {
      setMfa({
        mfaToken: data.mfaToken,
        challengeId: data.challengeId,
        channel: data.channel,
      });
      return;
    }
    if (!('phoneChangeReauthToken' in data) || !data.phoneChangeReauthToken) {
      throw new Error('Re-authentication failed');
    }
    onComplete(data.phoneChangeReauthToken);
  }

  async function identify() {
    setLoading(true);
    setError(null);
    try {
      const result = (await api('/auth/me/phone/reauth/identify', {
        email: email.trim(),
      })) as PhoneReauthIdentifyResponse;
      setMethod(result.method);
      if (result.method === 'email_otp') {
        const otp = (await api('/auth/me/phone/reauth/otp/request')) as {
          challengeId: string;
        };
        setChallengeId(otp.challengeId);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not continue');
    } finally {
      setLoading(false);
    }
  }

  async function submitPassword() {
    setLoading(true);
    setError(null);
    try {
      const result = (await api('/auth/me/phone/reauth/password', {
        password,
      })) as PhoneReauthResponse;
      handleReauthResult(result);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Re-authentication failed');
    } finally {
      setLoading(false);
    }
  }

  async function submitEmailOtp() {
    setLoading(true);
    setError(null);
    try {
      const result = (await api('/auth/me/phone/reauth/otp/verify', {
        challengeId,
        code: code.trim(),
      })) as PhoneReauthResponse;
      handleReauthResult(result);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Re-authentication failed');
    } finally {
      setLoading(false);
    }
  }

  async function submitMfa() {
    if (!mfa) return;
    setLoading(true);
    setError(null);
    try {
      const result = (await api('/auth/me/phone/reauth/mfa', {
        challengeId: mfa.challengeId,
        code: code.trim(),
        mfaToken: mfa.mfaToken,
      })) as PhoneReauthResponse;
      handleReauthResult(result);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'MFA verification failed');
    } finally {
      setLoading(false);
    }
  }

  function startGoogle() {
    sessionStorage.setItem(PHONE_REAUTH_PENDING_KEY, '1');
    void signIn('google', { callbackUrl: '/oauth/phone-reauth' });
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="phone-reauth-title"
        className="w-full max-w-md space-y-4 rounded-lg border bg-background p-6 shadow-lg"
      >
        <div>
          <h2 id="phone-reauth-title" className="text-lg font-medium">
            Confirm it&apos;s you
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Re-authenticate before changing the phone number on your account.
          </p>
        </div>

        {mfa ? (
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">
              Enter the OTP sent to your{' '}
              {mfa.channel === 'email' ? 'email' : 'phone'}.
            </p>
            <div className="space-y-2">
              <Label htmlFor="phone-reauth-mfa">Code</Label>
              <Input
                id="phone-reauth-mfa"
                value={code}
                onChange={(e) => setCode(e.target.value)}
              />
            </div>
            <Button onClick={submitMfa} disabled={loading || !code.trim()}>
              Verify OTP
            </Button>
          </div>
        ) : !method ? (
          <div className="space-y-3">
            <div className="space-y-2">
              <Label htmlFor="phone-reauth-email">Email</Label>
              <Input
                id="phone-reauth-email"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>
            <Button onClick={identify} disabled={loading || !email.trim()}>
              Continue
            </Button>
          </div>
        ) : method === 'password' ? (
          <div className="space-y-3">
            <div className="space-y-2">
              <Label htmlFor="phone-reauth-password">Password</Label>
              <Input
                id="phone-reauth-password"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>
            <Button onClick={submitPassword} disabled={loading || !password}>
              Verify password
            </Button>
          </div>
        ) : method === 'google' ? (
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">
              Continue with Google to confirm this account.
            </p>
            <Button
              onClick={startGoogle}
              disabled={loading || !googleEnabled}
              variant="outline"
            >
              Continue with Google
            </Button>
          </div>
        ) : (
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">
              Enter the OTP sent to your email.
            </p>
            <div className="space-y-2">
              <Label htmlFor="phone-reauth-otp">Code</Label>
              <Input
                id="phone-reauth-otp"
                value={code}
                onChange={(e) => setCode(e.target.value)}
              />
            </div>
            <Button onClick={submitEmailOtp} disabled={loading || !code.trim()}>
              Verify OTP
            </Button>
          </div>
        )}

        {error && <p className="text-sm text-destructive">{error}</p>}
        <Button variant="ghost" size="sm" onClick={onCancel} disabled={loading}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
