import { OtpAuthForm } from '@/components/auth/otp-auth-form';

export default function SignInPage() {
  return (
    <main className="flex min-h-screen items-center justify-center p-6">
      <OtpAuthForm
        purpose="signin"
        title="Sign in"
        subtitle="Use email or WhatsApp OTP to continue."
      />
    </main>
  );
}
