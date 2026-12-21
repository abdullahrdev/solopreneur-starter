'use client';

import { useState } from 'react';
import Link from 'next/link';
import {
  GoogleAuthButton,
  OrDivider,
} from '@/components/auth/google-auth-button';
import { OtpAuthForm } from '@/components/auth/otp-auth-form';
import { PasswordLoginForm } from '@/components/auth/password-login-form';
import { Button } from '@/components/ui/button';

type Mode = 'password' | 'otp';

export function SignInPanel({ googleEnabled }: { googleEnabled: boolean }) {
  const [mode, setMode] = useState<Mode>('password');

  return (
    <main className="flex min-h-screen items-center justify-center p-6">
      <div className="mx-auto w-full max-w-md space-y-4">
        <div className="flex gap-2">
          <Button
            variant={mode === 'password' ? 'default' : 'outline'}
            size="sm"
            onClick={() => setMode('password')}
          >
            Password
          </Button>
          <Button
            variant={mode === 'otp' ? 'default' : 'outline'}
            size="sm"
            onClick={() => setMode('otp')}
          >
            OTP
          </Button>
        </div>

        {mode === 'password' ? (
          <div className="space-y-6 rounded-lg border p-6">
            <div>
              <h1 className="text-2xl font-semibold tracking-tight">Sign in</h1>
              <p className="mt-1 text-sm text-muted-foreground">
                Use your password or Google. If 2FA is on, you will also enter
                an OTP.
              </p>
            </div>
            <div className="space-y-4">
              <GoogleAuthButton enabled={googleEnabled} />
              <OrDivider />
              <PasswordLoginForm />
            </div>
            <div className="flex flex-wrap gap-3 text-sm text-muted-foreground">
              <Link className="underline" href="/signup">
                Sign up
              </Link>
              <Link className="underline" href="/forgot-password">
                Forgot password?
              </Link>
            </div>
          </div>
        ) : (
          <OtpAuthForm
            purpose="signin"
            title="Sign in with OTP"
            subtitle="Use email or WhatsApp OTP. Blocked if 2FA is enabled — use password first."
          />
        )}
      </div>
    </main>
  );
}
