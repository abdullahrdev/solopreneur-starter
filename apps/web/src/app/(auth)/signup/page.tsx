import {
  GoogleAuthButton,
  OrDivider,
} from '@/components/auth/google-auth-button';
import { PasswordSignupForm } from '@/components/auth/password-signup-form';
import { isGoogleAuthConfigured } from '@/lib/google-auth';

export default function SignUpPage() {
  return (
    <main className="flex min-h-screen items-center justify-center p-6">
      <PasswordSignupForm
        beforeFields={
          <div className="space-y-4">
            <GoogleAuthButton enabled={isGoogleAuthConfigured()} />
            <OrDivider />
          </div>
        }
      />
    </main>
  );
}
