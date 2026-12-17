import { SignInPanel } from '@/components/auth/signin-panel';
import { isGoogleAuthConfigured } from '@/lib/google-auth';

export default function SignInPage() {
  return <SignInPanel googleEnabled={isGoogleAuthConfigured()} />;
}
