import { SettingsShell } from '@/components/auth/settings-shell';
import { SiteHeader } from '@/components/site-header';

export default function SettingsPage() {
  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader />
      <SettingsShell />
    </div>
  );
}
