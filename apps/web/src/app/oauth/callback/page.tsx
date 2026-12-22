'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import type { OtpChannelId } from '@starter/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { getApiUrl } from '@/lib/features';

type MfaChallenge = {
  mfaToken: string;
  challengeId: string;
  channel: OtpChannelId;
};

function readMessage(data: { message?: string | string[] }, fallback: string) {
  if (Array.isArray(data.message)) return data.message.join(', ');
  return data.message ?? fallback;
}

export default function OAuthCallbackPage() {
  const router = useRouter();
  const { status } = useSession();
  const started = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [mfa, setMfa] = useState<MfaChallenge | null>(null);
  const [code, setCode] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (status === 'loading' || started.current) return;
    if (status !== 'authenticated') {
      setError('Google sign-in was not completed.');
      return;
    }

    started.current = true;
    const run = async () => {
      try {
        const res = await fetch('/api/auth/oauth-complete', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({}),
        });
        const json = (await res.json()) as {
          message?: string | string[];
          mfaRequired?: boolean;
          mfaToken?: string;
          challengeId?: string;
          channel?: OtpChannelId;
        };
        if (!res.ok) {
          throw new Error(readMessage(json, 'OAuth exchange failed'));
        }
        if (
          json.mfaRequired &&
          json.mfaToken &&
          json.challengeId &&
          json.channel
        ) {
          setMfa({
            mfaToken: json.mfaToken,
            challengeId: json.challengeId,
            channel: json.channel,
          });
          return;
        }
        router.replace('/');
        router.refresh();
      } catch (e) {
        setError(e instanceof Error ? e.message : 'OAuth exchange failed');
      }
    };

    void run();
  }, [router, status]);

  async function verifyMfa() {
    if (!mfa) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`${getApiUrl()}/auth/otp/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          challengeId: mfa.challengeId,
          code,
          mfaToken: mfa.mfaToken,
        }),
      });
      const data = (await res.json()) as {
        message?: string | string[];
        accessToken?: string;
        refreshToken?: string;
      };
      if (!res.ok) {
        throw new Error(readMessage(data, 'MFA verification failed'));
      }
      if (!data.accessToken || !data.refreshToken) {
        throw new Error('MFA verification failed');
      }
      const session = await fetch('/api/session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          accessToken: data.accessToken,
          refreshToken: data.refreshToken,
        }),
      });
      if (!session.ok) {
        throw new Error('Could not start the session');
      }
      router.replace('/');
      router.refresh();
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
              Two-factor authentication is on. Enter the code to finish signing
              in.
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
          {error ?? 'Completing sign-in…'}
        </p>
      )}
    </main>
  );
}
