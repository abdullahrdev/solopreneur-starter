import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { PhoneChangeReauthModal } from '../src/components/auth/phone-change-reauth-modal';

jest.mock('next-auth/react', () => ({
  signIn: jest.fn(),
}));

describe('PhoneChangeReauthModal', () => {
  const fetchMock = jest.fn();
  const onComplete = jest.fn();
  const onCancel = jest.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    onComplete.mockReset();
    onCancel.mockReset();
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

  it('shows the password step after identify returns password', async () => {
    fetchMock.mockImplementation((input: RequestInfo) => {
      const url = String(input);
      if (url.endsWith('/auth/me/phone/reauth/identify')) {
        return jsonResponse({ method: 'password' });
      }
      if (url.endsWith('/auth/me/phone/reauth/password')) {
        return jsonResponse({
          phoneChangeReauthToken: 'reauth-token',
          tokenType: 'Bearer',
          expiresAt: new Date().toISOString(),
        });
      }
      return jsonResponse({}, false, 500);
    });

    render(
      <PhoneChangeReauthModal
        accessToken="access-token"
        onCancel={onCancel}
        onComplete={onComplete}
      />,
    );

    fireEvent.change(screen.getByLabelText('Email'), {
      target: { value: 'a@example.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));

    expect(await screen.findByLabelText('Password')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Password'), {
      target: { value: 'Secret1!' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Verify password' }));

    await waitFor(() => {
      expect(onComplete).toHaveBeenCalledWith('reauth-token');
    });
  });

  it('requires MFA after password re-auth when the API returns mfaRequired', async () => {
    fetchMock.mockImplementation((input: RequestInfo) => {
      const url = String(input);
      if (url.endsWith('/auth/me/phone/reauth/identify')) {
        return jsonResponse({ method: 'password' });
      }
      if (url.endsWith('/auth/me/phone/reauth/password')) {
        return jsonResponse({
          mfaRequired: true,
          mfaToken: 'mfa-token',
          challengeId: 'chal-mfa',
          channel: 'email',
        });
      }
      if (url.endsWith('/auth/me/phone/reauth/mfa')) {
        return jsonResponse({
          phoneChangeReauthToken: 'reauth-token',
          tokenType: 'Bearer',
          expiresAt: new Date().toISOString(),
        });
      }
      return jsonResponse({}, false, 500);
    });

    render(
      <PhoneChangeReauthModal
        accessToken="access-token"
        onCancel={onCancel}
        onComplete={onComplete}
      />,
    );

    fireEvent.change(screen.getByLabelText('Email'), {
      target: { value: 'a@example.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    fireEvent.change(await screen.findByLabelText('Password'), {
      target: { value: 'Secret1!' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Verify password' }));

    expect(await screen.findByLabelText('Code')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Code'), {
      target: { value: '123456' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Verify OTP' }));

    await waitFor(() => {
      expect(onComplete).toHaveBeenCalledWith('reauth-token');
    });
    expect(fetchMock).toHaveBeenCalledWith(
      'http://localhost:3001/auth/me/phone/reauth/mfa',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          challengeId: 'chal-mfa',
          code: '123456',
          mfaToken: 'mfa-token',
        }),
      }),
    );
  });
});
