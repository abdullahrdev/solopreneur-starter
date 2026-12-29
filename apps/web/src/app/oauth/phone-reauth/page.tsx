'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import type { OtpChannelId, PhoneReauthResponse } from '@starter/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { getApiUrl } from '@/lib/features';
import {
  PHONE_REAUTH_PENDING_KEY,
  PHONE_REAUTH_TOKEN_KEY,
  PHONE_SETTINGS_OPEN_KEY,
} from '@/lib/phone-reauth';

function readMessage(data: { message?: string | string[] }, fallback: string) {
  if (Array.isArray(data.message)) return data.message.join(', ');
  return data.message ?? fallback;
}

async function getAccessToken(): Promise<string | null> {
  const res = await fetch('/api/session', { cache: 'no-store' });
  if (!res.ok) return null;
  const data = await res.json();
  return data.accessToken ?? null;
}

export default function PhoneReauthCallbackPage() {
  const router = useRouter();
  const { status } = useSession();
  const started = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [mfa, setMfa] = useState<{
    mfaToken: string;
    challengeId: string;
    channel: OtpChannelId;
  } | null>(null);
  const [code, setCode] = useState('');
  const [loading, setLoading] = useState(false);

  function finish(token: string) {
    sessionStorage.setItem(PHONE_REAUTH_TOKEN_KEY, token);
    sessionStorage.setItem(PHONE_SETTINGS_OPEN_KEY, '1');
    sessionStorage.removeItem(PHONE_REAUTH_PENDING_KEY);
    router.replace('/settings');
  }

  useEffect(() => {
    if (status === 'loading' || started.current) return;
    if (status !== 'authenticated') {
      setError('Google re-authentication was not completed.');
      return;
    }

    started.current = true;
    const run = async () => {
      try {
        const accessToken = await getAccessToken();
        if (!accessToken) {
          throw new Error('Sign in to change the phone on your account.');
        }
        const tokenRes = await fetch('/api/auth/google-id-token', {
          method: 'POST',
        });
        const tokenJson = (await tokenRes.json()) as {
          idToken?: string;
          message?: string;
        };
        if (!tokenRes.ok || !tokenJson.idToken) {
          throw new Error(
            tokenJson.message ?? 'Google re-authentication was not completed',
          );
        }

        const res = await fetch(`${getApiUrl()}/auth/me/phone/reauth/google`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ idToken: tokenJson.idToken }),
        });
        const data = (await res.json()) as PhoneReauthResponse & {
          message?: string | string[];
        };
        if (!res.ok) {
          throw new Error(readMessage(data, 'Google re-authentication failed'));
        }
        if ('mfaRequired' in data && data.mfaRequired) {
          setMfa({
            mfaToken: data.mfaToken,
            challengeId: data.challengeId,
            channel: data.channel,
          });
          return;
        }
        if (
          !('phoneChangeReauthToken' in data) ||
          !data.phoneChangeReauthToken
        ) {
          throw new Error('Google re-authentication failed');
        }
        finish(data.phoneChangeReauthToken);
      } catch (e) {
        setError(
          e instanceof Error ? e.message : 'Google re-authentication failed',
        );
      }
    };

    void run();
  }, [router, status]);

  async function verifyMfa() {
    if (!mfa) return;
    setLoading(true);
    setError(null);
    try {
      const accessToken = await getAccessToken();
      if (!accessToken) {
        throw new Error('Sign in to change the phone on your account.');
      }
      const res = await fetch(`${getApiUrl()}/auth/me/phone/reauth/mfa`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          challengeId: mfa.challengeId,
          code,
          mfaToken: mfa.mfaToken,
        }),
      });
      const data = (await res.json()) as PhoneReauthResponse & {
        message?: string | string[];
      };
      if (!res.ok) {
        throw new Error(readMessage(data, 'MFA verification failed'));
      }
      if (!('phoneChangeReauthToken' in data) || !data.phoneChangeReauthToken) {
        throw new Error('MFA verification failed');
      }
      finish(data.phoneChangeReauthToken);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'MFA verification failed');
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center p-6">
      {mfa ? (
        <div className="w-full max-w-md space-y-4 rounded-lg border p-6">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">
              Check your {mfa.channel === 'email' ? 'email' : 'phone'}
            </h1>
            <p className="mt-1 text-sm text-muted-foreground">
              Two-factor authentication is on. Enter the code to continue
              changing your phone.
            </p>
          </div>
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
      ) : (
        <p className="text-sm text-muted-foreground">
          {error ?? 'Completing re-authentication…'}
        </p>
      )}
    </main>
  );
}
