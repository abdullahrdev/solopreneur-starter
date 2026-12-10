import { OtpAuthForm } from '@/components/auth/otp-auth-form';

export default function ForgotPasswordPage() {
  return (
    <main className="flex min-h-screen items-center justify-center p-6">
      <OtpAuthForm
        purpose="forgot_password"
        title="Sign in with OTP"
        subtitle="Forgot your password? Verify OTP to sign in. Change your password later in Settings if you want."
      />
    </main>
  );
}
