import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SettingsSecurityForm } from '@/components/auth/settings-security-form';

jest.mock('next/navigation', () => ({
  useRouter: () => ({
    push: jest.fn(),
    refresh: jest.fn(),
    replace: jest.fn(),
  }),
}));

function mockSignedInUser(user: Record<string, unknown>) {
  global.fetch = jest.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url === '/api/session') {
      return {
        ok: true,
        json: async () => ({ accessToken: 'token' }),
      } as Response;
    }
    if (url.endsWith('/auth/me')) {
      return {
        ok: true,
        json: async () => user,
      } as Response;
    }
    throw new Error(`Unexpected fetch: ${url}`);
  }) as typeof fetch;
}

describe('SettingsSecurityForm', () => {
  afterEach(() => {
    jest.resetAllMocks();
  });

  it('lets a Google-only user add a password and keeps 2FA disabled', async () => {
    mockSignedInUser({
      id: 'user-1',
      email: 'google@example.com',
      phone: null,
      name: 'Google User',
      role: 'USER',
      hasPassword: false,
      twoFactorEnabled: false,
      hasGoogle: true,
    });

    render(<SettingsSecurityForm />);

    await waitFor(() => {
      expect(screen.getByText('Google connected')).toBeInTheDocument();
    });
    expect(
      screen.getByText(
        'This account signs in with Google. Add a password to also sign in with email.',
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Add password' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Confirm password')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Enable 2FA' })).toBeDisabled();
    expect(
      screen.getByText('Add a password before enabling 2FA.'),
    ).toBeInTheDocument();
  });

  it('shows change password after a Google user has added a password', async () => {
    mockSignedInUser({
      id: 'user-1',
      email: 'google@example.com',
      phone: null,
      name: 'Google User',
      role: 'USER',
      hasPassword: true,
      twoFactorEnabled: false,
      hasGoogle: true,
    });

    render(<SettingsSecurityForm />);

    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: 'Change password' }),
      ).toBeInTheDocument();
    });
    expect(screen.getByText('Google connected')).toBeInTheDocument();
    expect(screen.getByText('Confirm password')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Enable 2FA' })).toBeEnabled();
  });

  it('rejects a new password when the confirmation does not match', async () => {
    mockSignedInUser({
      id: 'user-1',
      email: 'google@example.com',
      phone: null,
      name: 'Google User',
      role: 'USER',
      hasPassword: false,
      twoFactorEnabled: false,
      hasGoogle: true,
    });

    render(<SettingsSecurityForm />);

    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: 'Add password' }),
      ).toBeInTheDocument();
    });

    const passwordInputs = document.querySelectorAll('input[type="password"]');
    fireEvent.change(passwordInputs[0], { target: { value: 'Abcdef1!' } });
    fireEvent.change(passwordInputs[1], { target: { value: 'Abcdef1?' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add password' }));

    expect(
      await screen.findByText('Passwords do not match'),
    ).toBeInTheDocument();
    expect(global.fetch).not.toHaveBeenCalledWith(
      expect.stringContaining('/auth/password/set'),
      expect.anything(),
    );
  });
});
