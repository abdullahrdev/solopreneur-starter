import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { signIn } from 'next-auth/react';
import {
  GoogleAuthButton,
  OrDivider,
} from '@/components/auth/google-auth-button';

jest.mock('next-auth/react', () => ({
  signIn: jest.fn(),
}));

describe('GoogleAuthButton', () => {
  afterEach(() => {
    jest.clearAllMocks();
  });

  it('shows Continue with Google without starting OAuth when credentials are missing', () => {
    render(<GoogleAuthButton enabled={false} />);
    const button = screen.getByRole('button', { name: 'Continue with Google' });
    expect(button).toHaveAttribute('aria-disabled', 'true');
    expect(button.querySelector('svg')).not.toBeNull();
    fireEvent.click(button);
    expect(signIn).not.toHaveBeenCalled();
  });

  it('starts the Google Auth.js flow only when sign-in is configured', () => {
    render(<GoogleAuthButton enabled={true} />);
    fireEvent.click(
      screen.getByRole('button', { name: 'Continue with Google' }),
    );
    expect(signIn).toHaveBeenCalledWith('google', {
      callbackUrl: '/oauth/callback',
    });
  });
});

describe('OrDivider', () => {
  it('renders an OR separator', () => {
    render(<OrDivider />);
    expect(screen.getByRole('separator')).toHaveTextContent('OR');
  });
});
