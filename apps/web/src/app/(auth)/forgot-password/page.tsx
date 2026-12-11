import { OtpAuthForm } from '@/components/auth/otp-auth-form';

export default function ForgotPasswordPage() {
  return (
    <main className="flex min-h-screen items-center justify-center p-6">
      <OtpAuthForm
        purpose="forgot_password"
        title="Forgot password"
        subtitle="Verify OTP to sign in. You can change your password later in Settings."
      />
    </main>
  );
}
