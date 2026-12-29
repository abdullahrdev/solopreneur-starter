import React from 'react';
import { render, screen } from '@testing-library/react';
import { SettingsShell } from '../src/components/auth/settings-shell';

jest.mock('next/navigation', () => ({
  usePathname: () => '/settings',
}));

jest.mock('../src/components/auth/settings-security-form', () => ({
  SettingsSecurityForm: () => <div>security-form</div>,
}));

jest.mock('../src/components/auth/settings-email-form', () => ({
  SettingsEmailForm: () => <div>email-form</div>,
}));

jest.mock('../src/components/auth/settings-phone-form', () => ({
  SettingsPhoneForm: () => <div>phone-form</div>,
}));

jest.mock('../src/components/auth/settings-sessions', () => ({
  SettingsSessions: () => <div>sessions</div>,
}));

describe('SettingsShell phone nav', () => {
  const originalChannels = process.env.NEXT_PUBLIC_OTP_CHANNELS;

  afterEach(() => {
    process.env.NEXT_PUBLIC_OTP_CHANNELS = originalChannels;
  });

  it('hides Phone settings when WhatsApp OTP is disabled', () => {
    process.env.NEXT_PUBLIC_OTP_CHANNELS = 'email';
    render(<SettingsShell />);

    expect(screen.getByRole('button', { name: 'Email' })).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Phone' }),
    ).not.toBeInTheDocument();
  });

  it('shows Phone settings when WhatsApp OTP is enabled', () => {
    process.env.NEXT_PUBLIC_OTP_CHANNELS = 'email,whatsapp';
    render(<SettingsShell />);

    expect(screen.getByRole('button', { name: 'Phone' })).toBeInTheDocument();
  });
});
