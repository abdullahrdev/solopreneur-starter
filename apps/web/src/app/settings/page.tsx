import { SettingsSecurityForm } from '@/components/auth/settings-security-form';
import { SiteHeader } from '@/components/site-header';
export default function SettingsPage() {
  return (
    <div>
      <SiteHeader />
      <main className="mx-auto w-full max-w-lg space-y-6 p-6">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Manage your password and optional OTP two-factor authentication.
          </p>
        </div>
        <SettingsSecurityForm />
      </main>
    </div>
  );
}
