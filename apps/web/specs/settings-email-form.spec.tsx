import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SettingsEmailForm } from '../src/components/auth/settings-email-form';

const user = {
  id: 'user-1',
  email: 'a@example.com',
  phone: null,
  name: null,
  role: 'USER',
  hasPassword: true,
  twoFactorEnabled: false,
};

describe('SettingsEmailForm', () => {
  const fetchMock = jest.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    global.fetch = fetchMock as unknown as typeof fetch;
  });

  function jsonResponse(body: unknown, ok = true, status = ok ? 200 : 400) {
    return Promise.resolve({
      ok,
      status,
      json: async () => body,
    });
  }

  it('changes email after OTP verification and reloads the current user', async () => {
    fetchMock.mockImplementation((input: RequestInfo) => {
      const url = String(input);
      if (url === '/api/session') {
        return jsonResponse({ accessToken: 'access-token' });
      }
      if (url.endsWith('/auth/me')) {
        const updated = fetchMock.mock.calls.some(([called]) =>
          String(called).includes('/auth/me/email/verify'),
        );
        return jsonResponse(
          updated ? { ...user, email: 'new@example.com' } : user,
        );
      }
      if (url.endsWith('/auth/me/email/request')) {
        return jsonResponse({
          challengeId: 'chal-email',
          channel: 'email',
          purpose: 'email_change',
          expiresAt: new Date().toISOString(),
        });
      }
      if (url.endsWith('/auth/me/email/verify')) {
        return jsonResponse({ ...user, email: 'new@example.com' });
      }
      return jsonResponse({}, false, 500);
    });

    render(<SettingsEmailForm />);

    expect(await screen.findByText('a@example.com')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('New email'), {
      target: { value: 'new@example.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send OTP' }));

    expect(await screen.findByLabelText('Code')).toBeInTheDocument();
    expect(screen.getByText('OTP sent to the new email')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Code'), {
      target: { value: '123456' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Verify OTP' }));

    expect(await screen.findByText('Email updated')).toBeInTheDocument();
    expect(screen.getByText('new@example.com')).toBeInTheDocument();

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        'http://localhost:3001/auth/me/email/verify',
        expect.objectContaining({
          method: 'POST',
          headers: expect.objectContaining({
            Authorization: 'Bearer access-token',
          }),
          body: JSON.stringify({ challengeId: 'chal-email', code: '123456' }),
        }),
      );
    });
  });

  it('shows API errors for a duplicate email', async () => {
    fetchMock.mockImplementation((input: RequestInfo) => {
      const url = String(input);
      if (url === '/api/session') {
        return jsonResponse({ accessToken: 'access-token' });
      }
      if (url.endsWith('/auth/me')) {
        return jsonResponse(user);
      }
      if (url.endsWith('/auth/me/email/request')) {
        return jsonResponse(
          { message: 'That email is already in use' },
          false,
          409,
        );
      }
      return jsonResponse({}, false, 500);
    });

    render(<SettingsEmailForm />);
    expect(await screen.findByText('a@example.com')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('New email'), {
      target: { value: 'taken@example.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send OTP' }));

    expect(
      await screen.findByText('That email is already in use'),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText('Code')).not.toBeInTheDocument();
  });
});
