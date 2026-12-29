'use client';

import { useEffect, useMemo, useState } from 'react';
import { KeyRound, Mail, MonitorSmartphone, Phone } from 'lucide-react';
import { SettingsEmailForm } from '@/components/auth/settings-email-form';
import { SettingsPhoneForm } from '@/components/auth/settings-phone-form';
import { SettingsSecurityForm } from '@/components/auth/settings-security-form';
import { SettingsSessions } from '@/components/auth/settings-sessions';
import { AppShell, AppSidebar } from '@/components/app-sidebar';
import { getClientOtpChannels } from '@/lib/features';
import { PHONE_SETTINGS_OPEN_KEY } from '@/lib/phone-reauth';

type SettingsSection = 'password' | 'email' | 'phone' | 'sessions';

export function SettingsShell() {
  const whatsappEnabled = useMemo(
    () => getClientOtpChannels().includes('whatsapp'),
    [],
  );
  const [section, setSection] = useState<SettingsSection>('password');

  useEffect(() => {
    if (
      whatsappEnabled &&
      sessionStorage.getItem(PHONE_SETTINGS_OPEN_KEY) === '1'
    ) {
      setSection('phone');
      sessionStorage.removeItem(PHONE_SETTINGS_OPEN_KEY);
    }
  }, [whatsappEnabled]);

  const title =
    section === 'password'
      ? 'Password & security'
      : section === 'email'
        ? 'Email'
        : section === 'phone'
          ? 'Phone'
          : 'Sessions';

  const description =
    section === 'password'
      ? 'Manage sign-in methods, your password, and optional OTP two-factor authentication.'
      : section === 'email'
        ? 'Change the email on your account. We will send a one-time code to the new address.'
        : section === 'phone'
          ? 'Add or change the phone on your account. We will send a WhatsApp code to the new number.'
          : 'Review and revoke signed-in sessions across your devices.';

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
              id: 'email',
              label: 'Email',
              icon: Mail,
              active: section === 'email',
              onSelect: () => setSection('email'),
            },
            ...(whatsappEnabled
              ? [
                  {
                    id: 'phone',
                    label: 'Phone',
                    icon: Phone,
                    active: section === 'phone',
                    onSelect: () => setSection('phone'),
                  },
                ]
              : []),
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
          <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{description}</p>
        </div>
        {section === 'password' ? (
          <SettingsSecurityForm />
        ) : section === 'email' ? (
          <SettingsEmailForm />
        ) : section === 'phone' ? (
          <SettingsPhoneForm />
        ) : (
          <SettingsSessions />
        )}
      </div>
    </AppShell>
  );
}
