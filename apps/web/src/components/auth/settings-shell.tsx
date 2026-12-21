'use client';

import { useState } from 'react';
import { KeyRound, MonitorSmartphone } from 'lucide-react';
import { SettingsSecurityForm } from '@/components/auth/settings-security-form';
import { SettingsSessions } from '@/components/auth/settings-sessions';
import { AppShell, AppSidebar } from '@/components/app-sidebar';

type SettingsSection = 'password' | 'sessions';

export function SettingsShell() {
  const [section, setSection] = useState<SettingsSection>('password');

  return (
    <AppShell
      sidebar={
        <AppSidebar
          title="Settings"
          storageKey="settings-sidebar-collapsed"
          items={[
            {
              id: 'password',
              label: 'Password',
              icon: KeyRound,
              active: section === 'password',
              onSelect: () => setSection('password'),
            },
            {
              id: 'sessions',
              label: 'Sessions',
              icon: MonitorSmartphone,
              active: section === 'sessions',
              onSelect: () => setSection('sessions'),
            },
          ]}
        />
      }
    >
      <div className="mx-auto w-full max-w-3xl space-y-6">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            {section === 'password' ? 'Password & security' : 'Sessions'}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {section === 'password'
              ? 'Manage sign-in methods, your password, and optional OTP two-factor authentication.'
              : 'Review and revoke signed-in sessions across your devices.'}
          </p>
        </div>
        {section === 'password' ? (
          <SettingsSecurityForm />
        ) : (
          <SettingsSessions />
        )}
      </div>
    </AppShell>
  );
}
