'use client';

import { useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { validatePassword } from '@starter/shared';
import { PasswordRules } from '@/components/auth/password-rules';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { getApiUrl } from '@/lib/features';

export function PasswordSignupForm({
  beforeFields,
}: {
  beforeFields?: ReactNode;
}) {
  const router = useRouter();
  const apiUrl = getApiUrl();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [challengeId, setChallengeId] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  function assertPasswordForm() {
    if (password !== confirmPassword) {
      throw new Error('Passwords do not match');
    }
    const check = validatePassword(password);
    if (!check.ok) {
      throw new Error(check.message ?? 'Invalid password');
    }
  }

  async function requestCode() {
    setLoading(true);
    setError(null);
    try {
      assertPasswordForm();
      const res = await fetch(`${apiUrl}/auth/otp/request`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          channel: 'email',
          destination: email,
          purpose: 'signup',
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.message ?? 'Request failed');
      }
      setChallengeId(data.challengeId);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Request failed');
    } finally {
      setLoading(false);
    }
  }

  async function verifyAndCreate() {
    setLoading(true);
    setError(null);
    try {
      assertPasswordForm();
      const res = await fetch(`${apiUrl}/auth/otp/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ challengeId, code, password }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.message ?? 'Verify failed');
      }
      if (!data.accessToken || !data.refreshToken) {
        throw new Error('Verify failed');
      }
      await fetch('/api/session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          accessToken: data.accessToken,
          refreshToken: data.refreshToken,
        }),
      });
      router.push(data.user?.role === 'ADMIN' ? '/admin' : '/');
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Verify failed');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="mx-auto w-full max-w-md space-y-6 rounded-lg border p-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">
          Create account
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Set a password and verify your email with OTP.
        </p>
      </div>

      {beforeFields}

      <div className="space-y-4">
        <div className="space-y-2">
          <Label>Email</Label>
          <Input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@example.com"
            disabled={Boolean(challengeId)}
          />
        </div>
        <div className="space-y-2">
          <Label>Password</Label>
          <Input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            disabled={Boolean(challengeId)}
          />
          <PasswordRules password={password} />
        </div>
        <div className="space-y-2">
          <Label>Confirm password</Label>
          <Input
            type="password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            disabled={Boolean(challengeId)}
          />
        </div>

        {!challengeId ? (
          <Button
            onClick={requestCode}
            disabled={loading || !email || !password || !confirmPassword}
          >
            Send verification code
          </Button>
        ) : (
          <div className="space-y-2">
            <Label>Email code</Label>
            <Input
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="6-digit code"
            />
            <p className="text-xs text-muted-foreground">
              In local dev without Resend, check the API terminal for the code.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button onClick={verifyAndCreate} disabled={loading || !code}>
                Verify and create account
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setChallengeId('');
                  setCode('');
                }}
                disabled={loading}
              >
                Edit details
              </Button>
            </div>
          </div>
        )}
      </div>

      <div className="flex gap-3 text-sm text-muted-foreground">
        <Link className="underline" href="/signin">
          Sign in
        </Link>
      </div>

      {error && <p className="text-sm text-destructive">{error}</p>}
    </div>
  );
}
