import { OtpAuthForm } from '@/components/auth/otp-auth-form';

export default function SignUpPage() {
  return (
    <main className="flex min-h-screen items-center justify-center p-6">
      <OtpAuthForm
        purpose="signup"
        title="Create account"
        subtitle="Verify with OTP to create your account."
      />
    </main>
  );
}
