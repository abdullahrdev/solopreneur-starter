import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SettingsPhoneForm } from '../src/components/auth/settings-phone-form';

jest.mock('next-auth/react', () => ({
  signIn: jest.fn(),
}));

const userWithoutPhone = {
  id: 'user-1',
  email: 'a@example.com',
  phone: null,
  name: null,
  role: 'USER',
  hasPassword: true,
  twoFactorEnabled: false,
  hasGoogle: false,
};

const userWithPhone = {
  ...userWithoutPhone,
  phone: '+923001111111',
};

describe('SettingsPhoneForm', () => {
  const fetchMock = jest.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    global.fetch = fetchMock as unknown as typeof fetch;
    sessionStorage.clear();
  });

  function jsonResponse(body: unknown, ok = true, status = ok ? 200 : 400) {
    return Promise.resolve({
      ok,
      status,
      json: async () => body,
    });
  }

  it('adds a phone after WhatsApp OTP verification without re-auth', async () => {
    fetchMock.mockImplementation((input: RequestInfo) => {
      const url = String(input);
      if (url === '/api/session') {
        return jsonResponse({ accessToken: 'access-token' });
      }
      if (url.endsWith('/auth/me')) {
        const updated = fetchMock.mock.calls.some(([called]) =>
          String(called).includes('/auth/me/phone/verify'),
        );
        return jsonResponse(
          updated
            ? { ...userWithoutPhone, phone: '+923001234567' }
            : userWithoutPhone,
        );
      }
      if (url.endsWith('/auth/me/phone/request')) {
        return jsonResponse({
          challengeId: 'chal-phone',
          channel: 'whatsapp',
          purpose: 'phone_change',
          expiresAt: new Date().toISOString(),
        });
      }
      if (url.endsWith('/auth/me/phone/verify')) {
        return jsonResponse({
          ...userWithoutPhone,
          phone: '+923001234567',
        });
      }
      return jsonResponse({}, false, 500);
    });

    render(<SettingsPhoneForm />);

    expect(await screen.findByText('Not set')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Phone number'), {
      target: { value: '3001234567' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send OTP' }));

    expect(await screen.findByLabelText('Code')).toBeInTheDocument();
    expect(
      screen.getByText('OTP sent to the new phone on WhatsApp'),
    ).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Code'), {
      target: { value: '123456' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Verify OTP' }));

    expect(await screen.findByText('Phone updated')).toBeInTheDocument();
    expect(screen.getByText('+923001234567')).toBeInTheDocument();

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        'http://localhost:3001/auth/me/phone/request',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({ phone: '+923001234567' }),
        }),
      );
    });
    expect(
      fetchMock.mock.calls.some(([url]) =>
        String(url).includes('/auth/me/phone/reauth'),
      ),
    ).toBe(false);
  });

  it('rejects a national number with the wrong length for the country', async () => {
    fetchMock.mockImplementation((input: RequestInfo) => {
      const url = String(input);
      if (url === '/api/session') {
        return jsonResponse({ accessToken: 'access-token' });
      }
      if (url.endsWith('/auth/me')) {
        return jsonResponse(userWithoutPhone);
      }
      return jsonResponse({}, false, 500);
    });

    render(<SettingsPhoneForm />);
    expect(await screen.findByText('Not set')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Phone number'), {
      target: { value: '300123456' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send OTP' }));

    expect(
      await screen.findByText(
        'Enter a valid phone number for the selected country',
      ),
    ).toBeInTheDocument();
    expect(
      fetchMock.mock.calls.some(([url]) =>
        String(url).includes('/auth/me/phone/request'),
      ),
    ).toBe(false);
  });

  it('opens the re-auth modal before changing an existing phone', async () => {
    fetchMock.mockImplementation((input: RequestInfo) => {
      const url = String(input);
      if (url === '/api/session') {
        return jsonResponse({ accessToken: 'access-token' });
      }
      if (url.endsWith('/auth/me')) {
        return jsonResponse(userWithPhone);
      }
      return jsonResponse({}, false, 500);
    });

    render(<SettingsPhoneForm />);
    expect(await screen.findByText('+923001111111')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Change Phone' }));

    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(screen.getByLabelText('Email')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Continue' }),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText('Phone number')).not.toBeInTheDocument();
  });
});
