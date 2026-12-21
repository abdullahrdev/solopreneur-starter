'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { AuthUser, OtpChannelId } from '@starter/shared';
import { validatePassword } from '@starter/shared';
import { PasswordRules } from '@/components/auth/password-rules';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { getApiUrl, getClientOtpChannels } from '@/lib/features';

async function getAccessToken(): Promise<string | null> {
  const res = await fetch('/api/session', { cache: 'no-store' });
  if (!res.ok) return null;
  const data = await res.json();
  return data.accessToken ?? null;
}

async function clearSessionAndSignIn(router: ReturnType<typeof useRouter>) {
  await fetch('/api/session', { method: 'DELETE' });
  router.push('/signin');
  router.refresh();
}

export function SettingsSecurityForm() {
  const router = useRouter();
  const apiUrl = getApiUrl();
  const channels = useMemo(() => getClientOtpChannels(), []);
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');

  const [forgotMode, setForgotMode] = useState(false);
  const [channel, setChannel] = useState<OtpChannelId>(channels[0] ?? 'email');
  const [destination, setDestination] = useState('');
  const [challengeId, setChallengeId] = useState('');
  const [code, setCode] = useState('');
  const [passwordChangeToken, setPasswordChangeToken] = useState('');
  const [otpNewPassword, setOtpNewPassword] = useState('');
  const [confirmOtpNewPassword, setConfirmOtpNewPassword] = useState('');

  const load = useCallback(async () => {
    setError(null);
    const accessToken = await getAccessToken();
    setToken(accessToken);
    if (!accessToken) {
      setUser(null);
      return;
    }
    const res = await fetch(`${apiUrl}/auth/me`, {
      headers: { Authorization: `Bearer ${accessToken}` },
      cache: 'no-store',
    });
    if (!res.ok) {
      setUser(null);
      setError('Could not load account');
      return;
    }
    const me = (await res.json()) as AuthUser;
    setUser(me);
    if (me.email) {
      setChannel('email');
      setDestination(me.email);
    } else if (me.phone) {
      setChannel('whatsapp');
      setDestination(me.phone);
    }
  }, [apiUrl]);

  useEffect(() => {
    void load();
  }, [load]);

  async function api(
    path: string,
    init: RequestInit & { json?: unknown } = {},
  ) {
    if (!token) throw new Error('Not signed in');
    const { json, ...rest } = init;
    const res = await fetch(`${apiUrl}${path}`, {
      ...rest,
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        ...(rest.headers ?? {}),
      },
      body: json !== undefined ? JSON.stringify(json) : rest.body,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.message ?? 'Request failed');
    }
    return data;
  }

  async function handleSetPassword() {
    setLoading(true);
    setError(null);
    setMessage(null);
    try {
      if (password !== confirmPassword) {
        throw new Error('Passwords do not match');
      }
      const check = validatePassword(password);
      if (!check.ok) throw new Error(check.message);
      const updated = await api('/auth/password/set', {
        method: 'POST',
        json: { password },
      });
      setUser(updated);
      setPassword('');
      setConfirmPassword('');
      setMessage('Password set');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed');
    } finally {
      setLoading(false);
    }
  }

  async function handleChangePassword() {
    setLoading(true);
    setError(null);
    setMessage(null);
    try {
      if (newPassword !== confirmNewPassword) {
        throw new Error('Passwords do not match');
      }
      const check = validatePassword(newPassword);
      if (!check.ok) throw new Error(check.message);
      await api('/auth/password/change', {
        method: 'POST',
        json: { currentPassword, newPassword },
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
      await clearSessionAndSignIn(router);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed');
    } finally {
      setLoading(false);
    }
  }

  async function requestPasswordChangeOtp() {
    setLoading(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch(`${apiUrl}/auth/otp/request`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          channel,
          destination,
          purpose: 'password_change',
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message ?? 'OTP request failed');
      setChallengeId(data.challengeId);
      setMessage('OTP sent');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'OTP request failed');
    } finally {
      setLoading(false);
    }
  }

  async function verifyPasswordChangeOtp() {
    setLoading(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch(`${apiUrl}/auth/otp/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ challengeId, code }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message ?? 'Verify failed');
      if (!data.passwordChangeToken) {
        throw new Error('Missing password change token');
      }
      setPasswordChangeToken(data.passwordChangeToken);
      setMessage('OTP verified — set a new password');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Verify failed');
    } finally {
      setLoading(false);
    }
  }

  async function submitOtpPasswordChange() {
    setLoading(true);
    setError(null);
    setMessage(null);
    try {
      if (otpNewPassword !== confirmOtpNewPassword) {
        throw new Error('Passwords do not match');
      }
      const check = validatePassword(otpNewPassword);
      if (!check.ok) throw new Error(check.message);
      const res = await fetch(`${apiUrl}/auth/password/change-with-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          passwordChangeToken,
          password: otpNewPassword,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          (data as { message?: string }).message ?? 'Change failed',
        );
      }
      setForgotMode(false);
      setChallengeId('');
      setCode('');
      setPasswordChangeToken('');
      setOtpNewPassword('');
      setConfirmOtpNewPassword('');
      await clearSessionAndSignIn(router);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Change failed');
    } finally {
      setLoading(false);
    }
  }

  async function toggleTwoFactor(enabled: boolean) {
    setLoading(true);
    setError(null);
    setMessage(null);
    try {
      const updated = await api('/auth/me/two-factor', {
        method: 'PATCH',
        json: { enabled },
      });
      setUser(updated);
      setMessage(enabled ? '2FA enabled' : '2FA disabled');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed');
    } finally {
      setLoading(false);
    }
  }

  if (!token || !user) {
    return (
      <p className="text-sm text-muted-foreground">
        Sign in to manage password and 2FA.
      </p>
    );
  }

  return (
    <div className="space-y-8">
      <section className="space-y-3">
        <h2 className="text-lg font-medium">Sign-in methods</h2>
        <div className="flex flex-wrap items-center gap-2">
          {user.hasGoogle ? (
            <Badge variant="secondary">Google connected</Badge>
          ) : (
            <Badge variant="outline">Google not connected</Badge>
          )}
          {user.hasPassword ? (
            <Badge variant="secondary">Password set</Badge>
          ) : (
            <Badge variant="outline">No password</Badge>
          )}
        </div>
        {user.hasGoogle && !user.hasPassword ? (
          <p className="text-sm text-muted-foreground">
            This account signs in with Google. Add a password to also sign in
            with email.
          </p>
        ) : null}
      </section>

      <section className="space-y-4">
        <h2 className="text-lg font-medium">Password</h2>
        {!user.hasPassword ? (
          <div className="space-y-3">
            {user.hasGoogle ? (
              <p className="text-sm text-muted-foreground">
                Add a password if you also want to sign in without Google.
              </p>
            ) : null}
            <div className="space-y-2">
              <Label>New password</Label>
              <Input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
              <PasswordRules password={password} />
            </div>
            <div className="space-y-2">
              <Label>Confirm password</Label>
              <Input
                type="password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
              />
            </div>
            <Button
              onClick={handleSetPassword}
              disabled={loading || !password || !confirmPassword}
            >
              {user.hasGoogle ? 'Add password' : 'Set password'}
            </Button>
          </div>
        ) : !forgotMode ? (
          <div className="space-y-3">
            <div className="space-y-2">
              <Label>Current password</Label>
              <Input
                type="password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label>New password</Label>
              <Input
                type="password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
              />
              <PasswordRules password={newPassword} />
            </div>
            <div className="space-y-2">
              <Label>Confirm password</Label>
              <Input
                type="password"
                value={confirmNewPassword}
                onChange={(e) => setConfirmNewPassword(e.target.value)}
              />
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                onClick={handleChangePassword}
                disabled={
                  loading ||
                  !currentPassword ||
                  !newPassword ||
                  !confirmNewPassword
                }
              >
                Change password
              </Button>
              <Button
                variant="outline"
                onClick={() => setForgotMode(true)}
                disabled={loading}
              >
                Forgot current password
              </Button>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">
              Verify OTP, then set a new password without the current one.
            </p>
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
              />
            </div>
            {!passwordChangeToken && (
              <>
                <Button
                  onClick={requestPasswordChangeOtp}
                  disabled={loading || !destination}
                >
                  Send OTP
                </Button>
                {challengeId && (
                  <div className="space-y-2">
                    <Label>Code</Label>
                    <Input
                      value={code}
                      onChange={(e) => setCode(e.target.value)}
                    />
                    <Button
                      onClick={verifyPasswordChangeOtp}
                      disabled={loading || !code}
                    >
                      Verify OTP
                    </Button>
                  </div>
                )}
              </>
            )}
            {passwordChangeToken && (
              <div className="space-y-2">
                <Label>New password</Label>
                <Input
                  type="password"
                  value={otpNewPassword}
                  onChange={(e) => setOtpNewPassword(e.target.value)}
                />
                <PasswordRules password={otpNewPassword} />
                <Label>Confirm password</Label>
                <Input
                  type="password"
                  value={confirmOtpNewPassword}
                  onChange={(e) => setConfirmOtpNewPassword(e.target.value)}
                />
                <Button
                  onClick={submitOtpPasswordChange}
                  disabled={
                    loading || !otpNewPassword || !confirmOtpNewPassword
                  }
                >
                  Save new password
                </Button>
              </div>
            )}
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setForgotMode(false);
                setChallengeId('');
                setCode('');
                setPasswordChangeToken('');
                setOtpNewPassword('');
                setConfirmOtpNewPassword('');
              }}
            >
              Cancel
            </Button>
          </div>
        )}
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-medium">Two-factor authentication</h2>
        <p className="text-sm text-muted-foreground">
          When enabled, password sign-in also requires an OTP. OTP-alone sign-in
          is blocked.
          {user.hasGoogle ? ' Google sign-in will also ask for the OTP.' : null}
        </p>
        <p className="text-sm">
          Status: {user.twoFactorEnabled ? 'On' : 'Off'}
        </p>
        <Button
          onClick={() => toggleTwoFactor(!user.twoFactorEnabled)}
          disabled={loading || (!user.hasPassword && !user.twoFactorEnabled)}
          variant={user.twoFactorEnabled ? 'outline' : 'default'}
        >
          {user.twoFactorEnabled ? 'Disable 2FA' : 'Enable 2FA'}
        </Button>
        {!user.hasPassword && (
          <p className="text-xs text-muted-foreground">
            {user.hasGoogle
              ? 'Add a password before enabling 2FA.'
              : 'Set a password before enabling 2FA.'}
          </p>
        )}
      </section>

      {message && <p className="text-sm text-green-700">{message}</p>}
      {error && <p className="text-sm text-destructive">{error}</p>}
    </div>
  );
}
